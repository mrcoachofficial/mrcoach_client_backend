const TrainerReview = require('../models/TrainerReview');

const parseTrainerId = value => {
  const trainerId = Number(value);
  return Number.isInteger(trainerId) && trainerId > 0 ? trainerId : null;
};

const buildSummary = (trainerId, reviews) => {
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let totalRating = 0;

  for (const review of reviews) {
    const rating = Number(review.rating);
    if (Number.isFinite(rating) && rating >= 1 && rating <= 5) {
      totalRating += rating;
      distribution[Math.round(rating)] += 1;
    }
  }

  const totalReviews = reviews.length;

  return {
    trainer_id: trainerId,
    average_rating: totalReviews
      ? Number((totalRating / totalReviews).toFixed(2))
      : 0,
    total_reviews: totalReviews,
    distribution,
    reviews: reviews.map(review => ({
      id: review._id,
      trainer_id: review.trainerId,
      user_name: review.userName,
      rating: review.rating,
      review: review.review,
      created_at: review.createdAt,
      updated_at: review.updatedAt
    }))
  };
};

const getTrainerReviews = async (req, res) => {
  try {
    const trainerId = parseTrainerId(req.params.trainerId);
    if (trainerId === null) {
      return res.status(400).json({
        success: false,
        message: 'A valid trainer id is required'
      });
    }

    const reviews = await TrainerReview.find({ trainerId })
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean();

    return res.json({
      success: true,
      data: buildSummary(trainerId, reviews)
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Could not load trainer reviews'
    });
  }
};

const getTrainerReviewStatus = async (req, res) => {
  try {
    const trainerId = parseTrainerId(req.params.trainerId);
    if (trainerId === null) {
      return res.status(400).json({
        success: false,
        message: 'A valid trainer id is required'
      });
    }

    if (!req.user || !req.user._id) {
      return res.status(401).json({
        success: false,
        message: 'Please sign in to check your review status'
      });
    }

    const existingReview = await TrainerReview.exists({
      trainerId,
      userId: req.user._id.toString()
    });

    return res.json({
      success: true,
      data: {
        trainer_id: trainerId,
        has_reviewed: Boolean(existingReview)
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Could not check your review status'
    });
  }
};

const submitTrainerReview = async (req, res) => {
  try {
    const trainerId = parseTrainerId(req.params.trainerId);
    if (trainerId === null) {
      return res.status(400).json({
        success: false,
        message: 'A valid trainer id is required'
      });
    }

    const rating = Number(req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({
        success: false,
        message: 'Please select a star rating between 1 and 5'
      });
    }

    if (!req.user || !req.user._id) {
      return res.status(401).json({
        success: false,
        message: 'Please sign in to submit a review'
      });
    }

    const review = String(req.body.review ?? '').trim().slice(0, 1000);
    const userName =
      String(req.user.name ?? req.body.user_name ?? '').trim() || 'Customer';
    const userPhone = String(req.user.phone ?? req.body.user_phone ?? '').trim();
    const userId = req.user._id.toString();
    const existingReview = await TrainerReview.exists({ trainerId, userId });

    if (existingReview) {
      return res.status(409).json({
        success: false,
        message: 'You have already reviewed this trainer'
      });
    }

    await TrainerReview.create({
      trainerId,
      userId,
      rating,
      review,
      userName,
      userPhone
    });

    const reviews = await TrainerReview.find({ trainerId })
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean();

    return res.status(201).json({
      success: true,
      message: 'Review submitted successfully',
      data: buildSummary(trainerId, reviews)
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'You have already reviewed this trainer'
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message || 'Could not submit your review'
    });
  }
};

module.exports = {
  buildSummary,
  getTrainerReviews,
  getTrainerReviewStatus,
  submitTrainerReview
};
