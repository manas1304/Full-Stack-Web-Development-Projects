/// <reference types="node" />

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const ROWS = [
  { label: 'A', tier: 'VIP', price: 65000 },       // ₹650
  { label: 'B', tier: 'VIP', price: 65000 },       // ₹650
  { label: 'C', tier: 'EXECUTIVE', price: 42000 }, // ₹420
  { label: 'D', tier: 'EXECUTIVE', price: 42000 }, // ₹420
  { label: 'E', tier: 'STANDARD', price: 28000 },  // ₹280
  { label: 'F', tier: 'STANDARD', price: 28000 },  // ₹280
];

function buildSeatsForShow(showId: string) {
  const seats = [];
  for (const row of ROWS) {
    for (let num = 1; num <= 10; num++) {
      seats.push({
        showId,
        rowLabel: row.label,
        seatNumber: num,
        tier: row.tier,
        price: row.price,
      });
    }
  }
  return seats;
}

async function main() {
  console.log('🌱 Seeding Cineverse database...');

  // Clear existing seed data safely
  await prisma.bookingItem.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.show.deleteMany();
  await prisma.event.deleteMany();

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const dayAfter = new Date(Date.now() + 48 * 60 * 60 * 1000);

  const eventsData = [
    {
      title: 'Interstellar: IMAX 70mm Re-Release',
      description:
        'Experience Christopher Nolan’s sci-fi masterpiece in uncompressed IMAX Laser with Hans Zimmer’s remastered score.',
      category: 'Movie',
      venue: 'PVR Icon: Phoenix Palladium',
      city: 'Bengaluru',
      posterUrl: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800&q=80',
      shows: [
        { screenName: 'IMAX Laser Audi 1', startTime: new Date(tomorrow.setHours(19, 30, 0, 0)) },
        { screenName: 'IMAX Laser Audi 1', startTime: new Date(dayAfter.setHours(22, 15, 0, 0)) },
      ],
    },
    {
      title: 'Anuv Jain: Dastakhat India Tour',
      description:
        'An intimate live acoustic arena concert featuring fan favorites Husn, Baarishein, and Jo Tum Mere Ho.',
      category: 'Concert',
      venue: 'Jayamahal Palace Grounds',
      city: 'Bengaluru',
      posterUrl: 'https://images.unsplash.com/photo-1501281668745-f7f57925c3b4?w=800&q=80',
      shows: [
        { screenName: 'Main Arena Zone', startTime: new Date(tomorrow.setHours(18, 0, 0, 0)) },
        { screenName: 'Main Arena Zone', startTime: new Date(dayAfter.setHours(20, 0, 0, 0)) },
      ],
    },
    {
      title: 'Zakir Khan: Papa Yaar Live',
      description:
        'Brand-new stand-up comedy special exploring family, adulthood, and middle-class nostalgia.',
      category: 'Comedy',
      venue: 'Good Shepherd Auditorium',
      city: 'Bengaluru',
      posterUrl: 'https://images.unsplash.com/photo-1585699324551-f6c309eedeca?w=800&q=80',
      shows: [
        { screenName: 'Main Auditorium', startTime: new Date(tomorrow.setHours(20, 30, 0, 0)) },
        { screenName: 'Main Auditorium', startTime: new Date(dayAfter.setHours(17, 30, 0, 0)) },
      ],
    },
  ];

  for (const item of eventsData) {
    const event = await prisma.event.create({
      data: {
        title: item.title,
        description: item.description,
        category: item.category,
        venue: item.venue,
        city: item.city,
        posterUrl: item.posterUrl,
      },
    });

    for (const showInfo of item.shows) {
      const show = await prisma.show.create({
        data: {
          eventId: event.id,
          screenName: showInfo.screenName,
          startTime: showInfo.startTime,
        },
      });

      await prisma.seat.createMany({
        data: buildSeatsForShow(show.id),
      });
    }
  }

  console.log('✅ Seeded 3 events, 6 shows, and 360 seats!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });