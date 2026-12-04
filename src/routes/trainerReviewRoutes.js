const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  getTrainerReviews,
  getTrainerReviewStatus,
  submitTrainerReview
} = require('../controllers/trainerReviewController');

router.get('/:trainerId/status', protect, getTrainerReviewStatus);
router.get('/:trainerId', getTrainerReviews);
router.post('/:trainerId', protect, submitTrainerReview);

module.exports = router;
