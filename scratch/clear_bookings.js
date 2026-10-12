const dns = require('node:dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables from backend directory
dotenv.config({ path: path.join(__dirname, '../.env') });

const MONGO_URI = process.env.MONGO_URI;

if (!MONGO_URI) {
  console.error('Error: MONGO_URI is not defined in the environment variables.');
  process.exit(1);
}

// Import Models
const Booking = require('../src/models/Booking');
const EventBooking = require('../src/models/EventBooking');

async function clearBookings() {
  try {
    console.log('Connecting to MongoDB Atlas...');
    await mongoose.connect(MONGO_URI);
    console.log('Connected successfully.');

    // Delete all regular Bookings & Leads
    console.log('Deleting all bookings and enquiries...');
    const bookingResult = await Booking.deleteMany({});
    console.log(`Successfully deleted ${bookingResult.deletedCount} regular bookings.`);

    // Delete all Event Bookings
    console.log('Deleting all event bookings...');
    const eventBookingResult = await EventBooking.deleteMany({});
    console.log(`Successfully deleted ${eventBookingResult.deletedCount} event bookings.`);

    console.log('Database cleanup completed successfully.');
  } catch (error) {
    console.error('Error clearing bookings:', error);
  } finally {
    await mongoose.disconnect();
    console.log('Disconnected from MongoDB.');
  }
}

clearBookings();
