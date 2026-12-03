const mongoose = require('mongoose');

const trainerReviewSchema = new mongoose.Schema(
  {
    trainerId: {
      type: Number,
      required: [true, 'Trainer id is required'],
      index: true
    },
    userId: {
      type: String,
      required: [true, 'Customer id is required'],
      index: true
    },
    userName: {
      type: String,
      trim: true,
      default: 'Customer'
    },
    userPhone: {
      type: String,
      trim: true,
      default: ''
    },
    rating: {
      type: Number,
      required: [true, 'Rating is required'],
      min: [1, 'Rating must be at least 1'],
      max: [5, 'Rating cannot be more than 5'],
      validate: {
        validator: value => Number.isInteger(value),
        message: 'Rating must be a whole number between 1 and 5'
      }
    },
    review: {
      type: String,
      trim: true,
      maxlength: [1000, 'Review cannot be longer than 1000 characters'],
      default: ''
    }
  },
  { timestamps: true }
);

// A customer has one review per trainer. Re-submitting updates that review.
trainerReviewSchema.index({ trainerId: 1, userId: 1 }, { unique: true });

const TrainerReview = mongoose.model('TrainerReview', trainerReviewSchema);

module.exports = TrainerReview;
