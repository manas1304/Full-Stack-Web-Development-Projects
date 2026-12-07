const BASE_URL = 'http://localhost:5000/api/v1';
const CONCURRENT_USERS = 10; // Stays under the 12 req/min IP rate limiter while testing full HTTP + Redis + Postgres locking

interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

async function runConcurrencyStressTest() {
  console.log(`\n🔥 Starting Cineverse Concurrency Stress Test (${CONCURRENT_USERS} simultaneous users)...\n`);

  // 1. Register 10 distinct users and collect their JWT tokens
  const runId = Date.now();
  const tokens: string[] = [];

  for (let i = 1; i <= CONCURRENT_USERS; i++) {
    const res = await fetch(`${BASE_URL}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `Stress Tester ${i}`,
        email: `tester_${runId}_${i}@cineverse.test`,
        password: 'Password123!',
      }),
    });

    const json = (await res.json()) as ApiResponse<{ token: string }>;
    if (!res.ok || !json.data?.token) {
      throw new Error(`Failed to create test user ${i}: ${JSON.stringify(json)}`);
    }
    tokens.push(json.data.token);
  }
  console.log(`✅ Created ${tokens.length} authenticated test users`);

  // 2. Fetch the first available show and target seat
  const eventsRes = await fetch(`${BASE_URL}/events`);
  const eventsJson = (await eventsRes.json()) as ApiResponse<{
    events: Array<{ title: string; shows: Array<{ id: string }> }>;
  }>;

  const firstEvent = eventsJson.data?.events?.[0];
  const showId = firstEvent?.shows?.[0]?.id;
  if (!showId) {
    throw new Error('No seeded shows found. Run `npx tsx prisma/seed.ts` first.');
  }

  const seatsRes = await fetch(`${BASE_URL}/events/shows/${showId}/seats`);
  const seatsJson = (await seatsRes.json()) as ApiResponse<{
    seats: Array<{ id: string; label: string; status: string }>;
  }>;

  const targetSeat = seatsJson.data?.seats?.find((s) => s.status === 'AVAILABLE');
  if (!targetSeat) {
    throw new Error('No available seats found in this show.');
  }

  console.log(`🎯 Target Event : ${firstEvent.title}`);
  console.log(`💺 Target Seat  : ${targetSeat.label} (${targetSeat.id})\n`);

  // 3. Fire all 10 lock requests at the EXACT same millisecond
  console.log(`⚡ Firing ${CONCURRENT_USERS} simultaneous POST /bookings/lock requests...`);
  const startTime = performance.now();

  const responses = await Promise.all(
    tokens.map(async (token, idx) => {
      const res = await fetch(`${BASE_URL}/bookings/lock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          showId,
          seatIds: [targetSeat.id],
        }),
      });

      const body = (await res.json()) as ApiResponse<{ booking: { id: string } }>;
      return {
        user: `User #${idx + 1}`,
        status: res.status,
        code: body.success ? 'LOCK_ACQUIRED' : body.error?.code ?? 'UNKNOWN',
        bookingId: body.data?.booking?.id,
        winnerToken: body.success ? token : undefined,
      };
    })
  );

  const durationMs = (performance.now() - startTime).toFixed(2);
  console.log(`⏱️  All ${CONCURRENT_USERS} requests resolved in ${durationMs} ms\n`);

  // 4. Analyze and assert results
  const winners = responses.filter((r) => r.status === 201);
  const conflicts = responses.filter((r) => r.status === 409);

  console.table(
    responses.map(({ user, status, code }) => ({
      User: user,
      HTTP_Status: status,
      Outcome: code,
    }))
  );

  console.log(`\n📊 Summary:`);
  console.log(`   • Winners (201 Created)  : ${winners.length}`);
  console.log(`   • Rejected (409 Conflict): ${conflicts.length}`);

  if (winners.length === 1 && conflicts.length === CONCURRENT_USERS - 1) {
    console.log(`\n🏆 PASS: Zero double-bookings! Strictly 1 user locked Seat ${targetSeat.label}.`);
  } else {
    console.error(`\n❌ FAIL: Expected 1 winner and ${CONCURRENT_USERS - 1} conflicts.`);
    process.exitCode = 1;
  }

  // 5. Clean up: release the winning hold so the seat stays AVAILABLE for frontend testing
  const winner = winners[0];
  if (winner?.bookingId && winner?.winnerToken) {
    await fetch(`${BASE_URL}/bookings/${winner.bookingId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${winner.winnerToken}` },
    });
    console.log(`🧹 Cleaned up test booking — Seat ${targetSeat.label} is back to AVAILABLE.\n`);
  }
}

runConcurrencyStressTest().catch((err) => {
  console.error('❌ Stress test crashed:', err);
  process.exit(1);
});