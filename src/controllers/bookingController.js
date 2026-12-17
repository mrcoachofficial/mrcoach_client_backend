const Booking = require('../models/Booking');

// @desc    Create new booking (no payment gateway; requires admin approval before coach sees it)
// @route   POST /api/bookings
// @access  Private (Only logged in users can book)
const createBooking = async (req, res) => {
  try {
    // Only clients (users) should be able to book, not coaches!
    if (req.user.role === 'coach') {
      return res.status(403).json({ message: 'Access denied: Coaches cannot make client bookings.' });
    }

    // Check if maintenance mode is enabled
    const Config = require('../models/Config');
    const maintenance = await Config.findOne({ key: 'maintenanceMode' });
    if (maintenance && maintenance.value === true) {
      return res.status(503).json({ message: 'The booking portal is temporarily closed for maintenance. Please try again later.' });
    }

    const {
      serviceName,
      coachName,
      coachId,
      date,
      time,
      mode,
      bookingType,
      mobileNumber,
      address,
      name,
      email,
      gender,
      state,
      district,
      area,
      pincode,
      startPlan,
      availableDays,
      sourceWebsite,
      category,
      subcategories,
      priceRange
    } = req.body;

    // Update slot capacity if booking is a demo session
    if (bookingType && bookingType.toLowerCase() === 'demo' && date && time) {
      const Slot = require('../models/Slot');
      const slot = await Slot.findOne({ date, time });
      if (slot) {
        if (!slot.isAvailable || slot.capacity <= 0) {
          return res.status(400).json({ message: 'Selected time slot is no longer available.' });
        }
        slot.capacity -= 1;
        if (slot.capacity <= 0) {
          slot.isAvailable = false;
        }
        await slot.save();
      }
    }

    const now = new Date();
    const clientRecipient = email || mobileNumber || req.user.email || req.user.phone || '';
    const coachRecipient = coachName || '';

    const booking = new Booking({
      user: req.user._id, // Got this from the protect middleware!
      coachId: coachId || undefined,
      serviceName,
      coachName,
      date,
      time,
      price: 0,
      mode,
      bookingType,
      mobileNumber,
      address,
      paymentStatus: 'not_required',
      razorpayOrderId: '',
      razorpayPaymentId: '',
      status: 'pending_admin_approval',
      adminApproved: false,
      coachVisible: false,
      confirmations: {
        customer: {
          sent: true,
          sentAt: now,
          recipient: clientRecipient,
          message: `Booking request submitted for ${serviceName || 'session'} on ${date} at ${time}. Awaiting admin approval.`
        },
        coach: {
          sent: true,
          sentAt: now,
          recipient: coachRecipient,
          message: `New session request from ${name || req.user.name || 'a client'} on ${date} at ${time}. Will appear in your schedule once admin approves.`
        }
      },
      email,
      gender,
      state,
      district,
      area,
      pincode,
      startPlan,
      availableDays,
      sourceWebsite,
      category,
      subcategories,
      priceRange
    });

    const createdBooking = await booking.save();

    // TODO: Wire your push/email/SMS notification service here to dispatch
    // createdBooking.confirmations.customer.message to the customer and
    // createdBooking.confirmations.coach.message to the coach.

    // Update user profile fields with the onboarding questionnaire details
    const User = require('../models/User');
    await User.findByIdAndUpdate(req.user._id, {
      name: name || req.user.name,
      email: email || req.user.email,
      gender: gender || req.user.gender,
      state: state || req.user.state,
      district: district || req.user.district,
      area: area || req.user.area,
      pincode: pincode || req.user.pincode,
      serviceType: mode || req.user.serviceType,
      startPlan: startPlan || req.user.startPlan,
      availableDays: availableDays || req.user.availableDays,
      sourceWebsite: sourceWebsite || req.user.sourceWebsite,
      category: category || req.user.category,
      subcategories: subcategories || req.user.subcategories
    });

    // Auto-award a scratch card reward to the user (if rewards are enabled)
    const { autoAwardReward } = require('./rewardController');
    const reward = await autoAwardReward(req.user._id, `${serviceName} Booking`);

    res.status(201).json({
      ...createdBooking.toObject(),
      reward: reward ? {
        _id: reward._id,
        rewardAmount: reward.rewardAmount,
        title: reward.title,
        subTitle: reward.subTitle,
        condition: reward.condition,
        earnedFrom: reward.earnedFrom,
        expiryDate: reward.expiryDate,
        status: reward.status,
        theme: reward.theme
      } : null
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get logged in user's bookings
// @route   GET /api/bookings/mybookings
// @access  Private
const getMyBookings = async (req, res) => {
  try {
    const bookings = await Booking.find({ user: req.user._id }).sort({ date: 1 });
    res.json(bookings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get approved bookings for a coach (hidden until admin approves)
// @route   GET /api/bookings/coach
// @access  Private
const getCoachBookings = async (req, res) => {
  try {
    const query = {
      adminApproved: true,
      coachVisible: true,
      status: { $nin: ['pending_admin_approval', 'rejected', 'cancelled'] }
    };

    if (req.user.role === 'coach') {
      query.$or = [
        { coachId: req.user._id },
        { coachName: req.user.name }
      ];
    } else if (req.query.coachId) {
      query.coachId = req.query.coachId;
    } else if (req.query.coachName) {
      query.coachName = req.query.coachName;
    }

    const bookings = await Booking.find(query).sort({ date: 1 });
    res.json(bookings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin approves a booking so it becomes visible to the coach
// @route   PUT /api/bookings/:id/approve
// @access  Private (Admin)
const approveBooking = async (req, res) => {
  try {
    if (req.user.role && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Access denied: Admin approval required.' });
    }

    const booking = await Booking.findById(req.params.id);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    booking.adminApproved = true;
    booking.coachVisible = true;
    booking.status = 'confirmed';
    booking.approvedAt = new Date();
    booking.approvedBy = req.user._id;

    const updatedBooking = await booking.save();

    const { processBookingReward } = require('../services/referralService');
    await processBookingReward(booking._id);

    res.json(updatedBooking);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get all bookings (For Admin dashboard)
// @route   GET /api/bookings
// @access  Private
const getBookings = async (req, res) => {
  try {
    const bookings = await Booking.find({}).populate('user', 'id name email');
    res.json(bookings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update booking status (e.g. from pending_admin_approval to confirmed)
// @route   PUT /api/bookings/:id/status
// @access  Private
const updateBookingStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const booking = await Booking.findById(req.params.id);

    if (booking) {
      booking.status = status;
      if (status === 'confirmed' || status === 'completed') {
        booking.adminApproved = true;
        booking.coachVisible = true;
        booking.approvedAt = booking.approvedAt || new Date();
      } else if (status === 'pending_admin_approval' || status === 'pending') {
        booking.adminApproved = false;
        booking.coachVisible = false;
      }

      const updatedBooking = await booking.save();

      if (status === 'confirmed' || status === 'completed') {
        const { processBookingReward } = require('../services/referralService');
        await processBookingReward(booking._id);
      }

      res.json(updatedBooking);
    } else {
      res.status(404).json({ message: 'Booking not found' });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get configured coach price tiers
// @route   GET /api/bookings/price-tiers
// @access  Public
const getCoachPriceTiers = async (req, res) => {
  try {
    const Config = require('../models/Config');
    let coachPriceTiers = await Config.findOne({ key: 'coachPriceTiers' });
    if (!coachPriceTiers) {
      coachPriceTiers = await Config.create({
        key: 'coachPriceTiers',
        value: [
          { min: 0, max: 700, label: 'Entry Level Coaches', icon: 'person', color: '#2196F3' },
          { min: 700, max: 1000, label: 'Entry to Mid Level', icon: 'person', color: '#FFFF9800' },
          { min: 1000, max: 1200, label: 'Medium Level Coaches', icon: 'headset_mic', color: '#E91E63' },
          { min: 1200, max: 3000, label: 'Premium Level Coaches', icon: 'workspace_premium', color: '#FBC02D', isPlus: true }
        ]
      });
    }
    res.json(coachPriceTiers.value);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update booking address and precise geolocation (for home visits)
// @route   PUT /api/bookings/:id/location
// @access  Private
const updateBookingLocation = async (req, res) => {
  try {
    const { address, latitude, longitude, area, district, pincode } = req.body;
    const booking = await Booking.findById(req.params.id);

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    if (address) booking.address = address;
    if (latitude !== undefined && latitude !== null) booking.latitude = Number(latitude);
    if (longitude !== undefined && longitude !== null) booking.longitude = Number(longitude);
    if (area) booking.area = area;
    if (district) booking.district = district;
    if (pincode) booking.pincode = pincode;

    const updatedBooking = await booking.save();

    try {
      const User = require('../models/User');
      const user = await User.findById(req.user._id);
      if (user) {
        if (address) user.address = address;
        if (area) user.area = area;
        if (district) user.district = district;
        if (pincode) user.pincode = pincode;
        if (latitude !== undefined && longitude !== undefined && latitude !== null && longitude !== null) {
          user.location = {
            latitude: Number(latitude),
            longitude: Number(longitude),
            area: area || user.location?.area,
            district: district || user.location?.district,
            pincode: pincode || user.location?.pincode,
          };
        }
        await user.save();
      }
    } catch (_) {}

    res.json({
      success: true,
      message: 'Booking location updated successfully',
      booking: updatedBooking
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = {
  createBooking,
  getMyBookings,
  getCoachBookings,
  approveBooking,
  getBookings,
  updateBookingStatus,
  updateBookingLocation,
  getCoachPriceTiers
};