const express = require('express');
const router = express.Router();
const {
  createBooking,
  getMyBookings,
  getCoachBookings,
  approveBooking,
  getBookings,
  updateBookingStatus,
  updateBookingLocation,
  getCoachPriceTiers
} = require('../controllers/bookingController');

const { protect } = require('../middleware/authMiddleware');

router.route('/price-tiers').get(getCoachPriceTiers);

router.route('/')
  .post(protect, createBooking)
  .get(protect, getBookings);

router.route('/mybookings').get(protect, getMyBookings);
router.route('/coach').get(protect, getCoachBookings);

router.route('/:id/approve').put(protect, approveBooking);
router.route('/:id/status').put(protect, updateBookingStatus);
router.route('/:id/location').put(protect, updateBookingLocation);

module.exports = router;