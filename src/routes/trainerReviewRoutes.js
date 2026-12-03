const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  getTrainerReviews,
  submitTrainerReview
} = require('../controllers/trainerReviewController');

router.get('/:trainerId', getTrainerReviews);
router.post('/:trainerId', protect, submitTrainerReview);

module.exports = router;
