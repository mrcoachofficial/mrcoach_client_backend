const RewardCampaign = require('../models/RewardCampaign');
const mongoose = require('mongoose');
const UserReward = require('../models/UserReward');
const User = require('../models/User');
const Config = require('../models/Config');
const Notification = require('../models/Notification');
const UserWallet = require('../models/UserWallet');
const CoinTransaction = require('../models/CoinTransaction');
const Challenge = require('../models/Challenge');
const UserChallengeProgress = require('../models/UserChallengeProgress');
const {
  isValidCoordinate,
  validateDestinationArrival
} = require('../utils/challengeLocation');
const Voucher = require('../models/Voucher');

// Helper to auto-award reward on booking completion (creates a single campaign)
exports.autoAwardReward = async (userId, earnedFrom) => {
  try {
    const rewardsEnabled = await Config.findOne({ key: 'rewardsEnabled' });
    if (rewardsEnabled && rewardsEnabled.value === false) {
      console.log('Rewards system is disabled globally. Skipping auto-award.');
      return null;
    }

    const user = await User.findById(userId);
    if (!user) return null;

    const campaign = await RewardCampaign.create({
      title: '₹100 Cashback',
      subTitle: 'Booking Completion',
      rewardAmount: 100,
      theme: 'gold',
      condition: 'On next booking',
      campaignType: 'single',
      targetEmail: user.email,
      status: 'active'
    });

    const reward = await UserReward.create({
      user: userId,
      campaign: campaign._id,
      status: 'pending'
    });

    // Create in-app notification
    await Notification.create({
      user: userId,
      title: 'You received a scratch card!',
      message: `You earned a ₹100 cashback scratch card for completing your booking.`,
      type: 'reward'
    });

    return reward;
  } catch (error) {
    console.error('Error auto-awarding reward:', error);
    return null;
  }
};

// @desc    Get logged in user's rewards
// @route   GET /api/rewards
// @access  Private
exports.getUserRewards = async (req, res) => {
  try {
    const now = new Date();
    // 1. Fetch all active campaigns
    const activeCampaigns = await RewardCampaign.find({
      status: 'active',
      expiryDate: { $gt: now }
    });

    // 2. Synchronize rewards for the user
    for (const campaign of activeCampaigns) {
      let isEligible = false;
      if (campaign.campaignType === 'global') {
        isEligible = true;
      } else if (
        campaign.campaignType === 'single' &&
        campaign.targetEmail &&
        campaign.targetEmail.toLowerCase() === req.user.email.toLowerCase()
      ) {
        isEligible = true;
      }

      if (isEligible) {
        // Check if UserReward already exists for this campaign & user
        const existingReward = await UserReward.findOne({
          user: req.user._id,
          campaign: campaign._id
        });

        if (!existingReward) {
          await UserReward.create({
            user: req.user._id,
            campaign: campaign._id,
            status: 'pending'
          });
        }
      }
    }

    // 3. Retrieve all UserRewards
    const rewards = await UserReward.find({ user: req.user._id })
      .populate('campaign')
      .sort({ createdAt: -1 });

        // 4. Format to match previous response schema for frontend compatibility
    const formattedRewards = rewards
      .map(r => {
        if (!r.campaign) return null;
        return {
          _id: r._id,
          id: r._id,
          rewardAmount: r.campaign.rewardAmount,
          title: r.campaign.title,
          subTitle: r.campaign.subTitle,
          condition: r.campaign.condition,
          theme: r.campaign.theme,
          status: r.status,
          expiryDate: r.campaign.expiryDate,
          campaignId: r.campaign._id
        };
      })
      .filter(Boolean);

    res.json(formattedRewards);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update reward status (scratch or claim)
// @route   PUT /api/rewards/:id
// @access  Private
exports.updateRewardStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!['pending', 'scratched', 'claimed'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status' });
    }

    const reward = await UserReward.findOne({
      _id: req.params.id,
      user: req.user._id
    }).populate('campaign');

    if (!reward) {
      return res.status(404).json({ message: 'Reward not found' });
    }

    reward.status = status;
    if (status === 'scratched') {
      reward.scratchedAt = new Date();
    } else if (status === 'claimed') {
      reward.claimedAt = new Date();
      if (reward.campaign) {
        reward.campaign.redeemedCount = (reward.campaign.redeemedCount || 0) + 1;
        await reward.campaign.save();
      }
    }
    await reward.save();

    res.json({
      _id: reward._id,
      id: reward._id,
      status: reward.status,
      rewardAmount: reward.campaign?.rewardAmount,
      title: reward.campaign?.title
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin: Create new reward campaign
// @route   POST /api/rewards/admin/campaigns
// @access  Private/Admin
exports.createCampaign = async (req, res) => {
  try {
    const {
      title,
      subTitle,
      rewardAmount,
      theme,
      condition,
      expiryDate,
      campaignType,
      targetEmail,
      minBookingAmount,
      usageLimit
    } = req.body;

    const campaign = await RewardCampaign.create({
      title,
      subTitle,
      rewardAmount: parseFloat(rewardAmount),
      theme,
      condition,
      expiryDate: new Date(expiryDate),
      campaignType,
      targetEmail: targetEmail || '',
      minBookingAmount: parseFloat(minBookingAmount || 0),
      usageLimit: parseInt(usageLimit || 1),
      status: 'active'
    });

    // Trigger notification
    const notificationMsg = `You received a ${title} scratch card!`;
    if (campaignType === 'global') {
      // 1. Create global in-app notification (user = null)
      await Notification.create({
        user: null,
        title: 'New Reward Campaign!',
        message: notificationMsg,
        type: 'reward'
      });
      console.log('Global notification sent to all users.');
    } else if (campaignType === 'single' && targetEmail) {
      // 2. Create single user notification
      const user = await User.findOne({ email: targetEmail });
      if (user) {
        await UserReward.create({
          user: user._id,
          campaign: campaign._id,
          status: 'pending'
        });
        await Notification.create({
          user: user._id,
          title: 'New Reward Received!',
          message: notificationMsg,
          type: 'reward'
        });
      }
    }

    res.status(201).json({ success: true, campaign });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin: Get all campaigns with analytics
// @route   GET /api/rewards/admin/campaigns
// @access  Private/Admin
exports.getCampaigns = async (req, res) => {
  try {
    const campaigns = await RewardCampaign.find({}).sort({ createdAt: -1 });
    const totalUsersCount = await User.countDocuments({ role: 'user' });

    const campaignsWithAnalytics = await Promise.all(campaigns.map(async (c) => {
      const isGlobal = c.campaignType === 'global';
      
      // Analytics calculations
      const totalReached = isGlobal ? totalUsersCount : 1;
      const redeemedCount = c.redeemedCount || 0;
      const remainingUsers = Math.max(0, totalReached - redeemedCount);
      const isExpired = new Date() > c.expiryDate;

      return {
        ...c.toObject(),
        totalReached,
        redeemedCount,
        remainingUsers,
        isExpired
      };
    }));

    res.json(campaignsWithAnalytics);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin: Pause or Resume a Campaign
// @route   PUT /api/rewards/admin/campaigns/:id/status
// @access  Private/Admin
exports.toggleCampaignStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'paused'].includes(status)) {
      return res.status(400).json({ message: 'Invalid campaign status' });
    }

    const campaign = await RewardCampaign.findById(req.params.id);
    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' });
    }

    campaign.status = status;
    await campaign.save();

    res.json({ success: true, campaign });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin: Delete a Campaign
// @route   DELETE /api/rewards/admin/campaigns/:id
// @access  Private/Admin
exports.deleteCampaign = async (req, res) => {
  try {
    const campaign = await RewardCampaign.findById(req.params.id);
    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' });
    }

    // Delete associated UserRewards
    await UserReward.deleteMany({ campaign: campaign._id });
    await RewardCampaign.deleteOne({ _id: campaign._id });

    res.json({ success: true, message: 'Campaign removed successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Check rewards status config
// @route   GET /api/rewards/status
// @access  Public
exports.getRewardsStatus = async (req, res) => {
  try {
    let rewards = await Config.findOne({ key: 'rewardsEnabled' });
    if (!rewards) {
      rewards = await Config.create({ key: 'rewardsEnabled', value: true });
    }
    res.json({ rewardsEnabled: rewards.value });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// --- NEW COIN REWARDS & CHALLENGES ECOSYSTEM CONTROLLERS ---

// @desc    Get user's coin wallet
// @route   GET /api/rewards/wallet
// @access  Private
exports.getUserWallet = async (req, res) => {
  try {
    let wallet = await UserWallet.findOne({ userId: req.user._id });
    if (!wallet) {
      wallet = await UserWallet.create({ userId: req.user._id });
    }
    res.json(wallet);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get user's coin transaction history
// @route   GET /api/rewards/transactions
// @access  Private
exports.getCoinTransactions = async (req, res) => {
  try {
    const transactions = await CoinTransaction.find({ userId: req.user._id }).sort({ createdAt: -1 });
    res.json(transactions);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get user's challenges with progress
// @route   GET /api/rewards/challenges
// @access  Private
exports.getChallenges = async (req, res) => {
  try {
    const challenges = await Challenge.find({ isActive: true });
    const result = [];
    
    for (const challenge of challenges) {
      const progress = await UserChallengeProgress.findOneAndUpdate(
        { userId: req.user._id, challengeId: challenge._id },
        { $setOnInsert: { progress: 0, status: 'active' } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
      
      result.push({
        _id: challenge._id,
        title: challenge.title,
        type: challenge.type,
        activityType: challenge.activityType,
        target: challenge.target,
        rewardCoins: challenge.rewardCoins,
        isActive: challenge.isActive,
        userProgress: progress.progress,
        userStatus: progress.status,
        completedAt: progress.completedAt,
        source: progress.source,
        destination: progress.destination,
        startedAt: progress.startedAt
      });
    }
    
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update challenge progress
// @route   POST /api/rewards/challenges/:id/progress
// @access  Private
exports.updateChallengeProgress = async (req, res) => {
  try {
    const { progress, source, destination } = req.body;
    const submittedProgress = Number(progress);
    if (progress === null || progress === undefined ||
        !Number.isFinite(submittedProgress) || submittedProgress < 0) {
      return res.status(400).json({ message: 'A non-negative progress value is required' });
    }
    
    const challenge = await Challenge.findById(req.params.id);
    if (!challenge) {
      return res.status(404).json({ message: 'Challenge not found' });
    }

    const hasRoute = source !== undefined || destination !== undefined;
    if (hasRoute && (!isValidCoordinate(source) || !isValidCoordinate(destination))) {
      return res.status(400).json({ message: 'Valid source and destination coordinates are required' });
    }
    
    const existingProgress = await UserChallengeProgress.findOne({
      userId: req.user._id,
      challengeId: challenge._id
    });
    if (existingProgress?.status === 'claimed') {
      return res.status(400).json({ message: 'Challenge reward already claimed' });
    }

    const progressFilter = existingProgress
      ? { _id: existingProgress._id, status: { $ne: 'claimed' } }
      : { userId: req.user._id, challengeId: challenge._id };
    const userProgress = await UserChallengeProgress.findOneAndUpdate(
      progressFilter,
      {
        $max: { progress: Math.min(submittedProgress, challenge.target) },
        $setOnInsert: { status: 'active' }
      },
      {
        new: true,
        upsert: !existingProgress,
        setDefaultsOnInsert: true
      }
    );

    if (!userProgress) {
      return res.status(400).json({ message: 'Challenge reward already claimed' });
    }

    if (hasRoute) {
      if (userProgress.status !== 'active') {
        return res.status(409).json({ message: 'Only an active challenge route can be changed' });
      }
      userProgress.source = {
        latitude: Number(source.latitude),
        longitude: Number(source.longitude)
      };
      userProgress.destination = {
        latitude: Number(destination.latitude),
        longitude: Number(destination.longitude)
      };
      userProgress.startedAt = userProgress.startedAt || new Date();
      await userProgress.save();
    }

    res.json({
      success: true,
      userProgress: userProgress.progress,
      userStatus: userProgress.status
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Cancel and reset an active map challenge
// @route   POST /api/rewards/challenges/:id/cancel
// @access  Private
exports.cancelChallenge = async (req, res) => {
  try {
    const challenge = await Challenge.findById(req.params.id);
    if (!challenge) {
      return res.status(404).json({ message: 'Challenge not found' });
    }

    const progress = await UserChallengeProgress.findOneAndUpdate(
      {
        userId: req.user._id,
        challengeId: challenge._id,
        status: 'active'
      },
      {
        $set: { progress: 0 },
        $unset: {
          source: 1,
          destination: 1,
          startedAt: 1,
          completedAt: 1
        }
      },
      { new: true }
    );
    if (!progress) {
      return res.status(409).json({ message: 'This challenge is no longer active and cannot be reset' });
    }

    return res.json({
      success: true,
      userProgress: progress.progress,
      userStatus: progress.status
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

// @desc    Claim challenge reward coins
// @route   POST /api/rewards/challenges/:id/claim
// @access  Private
exports.claimChallengeReward = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { location } = req.body;
    const challengeId = req.params.id || req.body.trip_id || req.body.tripId || req.body.challenge_id;
    if (!mongoose.isValidObjectId(challengeId)) {
      return res.status(400).json({ message: 'A valid challenge trip_id is required' });
    }
    const challenge = await Challenge.findById(challengeId);
    if (!challenge) {
      return res.status(404).json({ message: 'Challenge not found' });
    }

    let wallet;
    await session.withTransaction(async () => {
      const userProgress = await UserChallengeProgress.findOne({
        userId: req.user._id,
        challengeId: challenge._id
      }).session(session);

      if (!userProgress || !userProgress.startedAt ||
          !isValidCoordinate(userProgress.source) ||
          !isValidCoordinate(userProgress.destination)) {
        const error = new Error('Challenge route has not been started');
        error.statusCode = 400;
        throw error;
      }

      if (userProgress.status === 'claimed') {
        const error = new Error('Challenge reward already claimed');
        error.statusCode = 409;
        throw error;
      }

      if (userProgress.progress < challenge.target) {
        const error = new Error('Challenge target distance has not been completed');
        error.statusCode = 400;
        throw error;
      }

      const arrival = validateDestinationArrival(
        userProgress.destination,
        location
      );
      if (!arrival.valid) {
        const error = new Error(arrival.reason);
        error.statusCode = 400;
        throw error;
      }

      const claimedProgress = await UserChallengeProgress.findOneAndUpdate(
        {
          _id: userProgress._id,
          status: { $in: ['active', 'completed'] }
        },
        { $set: { status: 'claimed', completedAt: new Date() } },
        { new: true, session }
      );

      if (!claimedProgress) {
        const error = new Error('Challenge reward already claimed');
        error.statusCode = 409;
        throw error;
      }

      wallet = await UserWallet.findOneAndUpdate(
        { userId: req.user._id },
        {
          $inc: {
            currentCoins: challenge.rewardCoins,
            lifetimeCoins: challenge.rewardCoins
          }
        },
        { new: true, upsert: true, setDefaultsOnInsert: true, session }
      );

      await CoinTransaction.create([{
        userId: req.user._id,
        type: 'earned',
        coins: challenge.rewardCoins,
        tripId: challenge._id,
        description: `Completed challenge: ${challenge.title}`
      }], { session });
    });

    res.json({
      success: true,
      coinsAwarded: challenge.rewardCoins,
      tripId: challenge._id,
      currentCoins: wallet.currentCoins,
      lifetimeCoins: wallet.lifetimeCoins
    });
  } catch (error) {
    if (error.statusCode) {
      if (error.statusCode === 409) {
        const progress = await UserChallengeProgress.findOne({
          userId: req.user._id,
          challengeId: req.params.id,
          status: 'claimed'
        });
        if (progress) {
          const existingWallet = await UserWallet.findOne({ userId: req.user._id });
          return res.json({
            success: true,
            alreadyClaimed: true,
            currentCoins: existingWallet?.currentCoins ?? 0,
            lifetimeCoins: existingWallet?.lifetimeCoins ?? 0
          });
        }
      }
      return res.status(error.statusCode).json({ message: error.message });
    }
    res.status(500).json({ message: error.message });
  } finally {
    await session.endSession();
  }
};

// @desc    Redeem coins for voucher
// @route   POST /api/rewards/vouchers/redeem
// @access  Private
exports.redeemCoinsForVoucher = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const coins = Number(req.body.coins);
    const coinOptions = {
      500: 5,
      1000: 10,
      2000: 15,
      5000: 25
    };
    
    if (!Number.isInteger(coins) || !coinOptions[coins]) {
      return res.status(400).json({ message: 'Invalid coins redemption option' });
    }
    
    const amount = coinOptions[coins];
    const codeMap = {
      5: 'DRUX5',
      10: 'DRUX10',
      15: 'DRUX15',
      25: 'DRUXMAX25'
    };
    const voucherCode = codeMap[amount] || `DRUX${amount}`;
    
    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + 30);

    let wallet;
    let voucher;
    await session.withTransaction(async () => {
      wallet = await UserWallet.findOneAndUpdate(
        { userId: req.user._id, currentCoins: { $gte: coins } },
        {
          $inc: {
            currentCoins: -coins,
            redeemedCoins: coins
          }
        },
        { new: true, session }
      );
      if (!wallet) {
        const error = new Error('Insufficient coins in wallet');
        error.statusCode = 400;
        throw error;
      }

      await CoinTransaction.create([{
        userId: req.user._id,
        type: 'redeemed',
        coins,
        description: `Redeemed for ${amount}% Discount Voucher`
      }], { session });

      [voucher] = await Voucher.create([{
        userId: req.user._id,
        voucherCode,
        amount,
        coinsUsed: coins,
        isPercentage: true,
        expiryDate,
        status: 'active'
      }], { session });
    });

    res.status(201).json({
      success: true,
      voucher,
      currentCoins: wallet.currentCoins,
      lifetimeCoins: wallet.lifetimeCoins,
      redeemedCoins: wallet.redeemedCoins
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ message: error.message });
  } finally {
    await session.endSession();
  }
};

// Helper for random int
function mathRandomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// @desc    Get user vouchers
// @route   GET /api/rewards/vouchers
// @access  Private
exports.getUserVouchers = async (req, res) => {
  try {
    const vouchers = await Voucher.find({ userId: req.user._id }).sort({ createdAt: -1 });
    res.json(vouchers);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Apply voucher to purchase
// @route   POST /api/rewards/vouchers/apply
// @access  Private
exports.applyVoucher = async (req, res) => {
  try {
    const { voucherCode } = req.body;
    if (!voucherCode) {
      return res.status(400).json({ message: 'Voucher code is required' });
    }
    
    const voucher = await Voucher.findOne({ voucherCode });
    if (!voucher) {
      return res.status(404).json({ message: 'Voucher not found' });
    }
    
    if (voucher.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'This voucher does not belong to you' });
    }
    
    if (voucher.status !== 'active') {
      return res.status(400).json({ message: `Voucher is already ${voucher.status}` });
    }
    
    if (new Date() > voucher.expiryDate) {
      voucher.status = 'expired';
      await voucher.save();
      return res.status(400).json({ message: 'Voucher has expired' });
    }
    
    res.json({
      success: true,
      message: 'Voucher is valid',
      voucher
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Mark voucher as used
// @route   POST /api/rewards/vouchers/use
// @access  Private
exports.useVoucher = async (req, res) => {
  try {
    const { voucherCode } = req.body;
    const voucher = await Voucher.findOne({ voucherCode });
    if (!voucher) {
      return res.status(404).json({ message: 'Voucher not found' });
    }
    
    if (voucher.status !== 'active') {
      return res.status(400).json({ message: 'Voucher is not active' });
    }
    
    if (new Date() > voucher.expiryDate) {
      voucher.status = 'expired';
      await voucher.save();
      return res.status(400).json({ message: 'Voucher has expired' });
    }
    
    voucher.status = 'used';
    await voucher.save();
    
    res.json({
      success: true,
      message: 'Voucher marked as used successfully',
      voucher
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// --- ADMIN CHALLENGES MANAGEMENT ---

// @desc    Admin: Create challenge
// @route   POST /api/rewards/admin/challenges
// @access  Private/Admin
exports.adminCreateChallenge = async (req, res) => {
  try {
    const { title, type, activityType, target, rewardCoins } = req.body;
    const challenge = await Challenge.create({
      title,
      type,
      activityType,
      target: parseFloat(target),
      rewardCoins: parseInt(rewardCoins)
    });
    res.status(201).json(challenge);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin: Get all challenges
// @route   GET /api/rewards/admin/challenges
// @access  Private/Admin
exports.adminGetChallenges = async (req, res) => {
  try {
    const challenges = await Challenge.find({}).sort({ createdAt: -1 });
    res.json(challenges);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin: Update challenge
// @route   PUT /api/rewards/admin/challenges/:id
// @access  Private/Admin
exports.adminUpdateChallenge = async (req, res) => {
  try {
    const challenge = await Challenge.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!challenge) {
      return res.status(404).json({ message: 'Challenge not found' });
    }
    res.json(challenge);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin: Delete challenge
// @route   DELETE /api/rewards/admin/challenges/:id
// @access  Private/Admin
exports.adminDeleteChallenge = async (req, res) => {
  try {
    const challenge = await Challenge.findByIdAndDelete(req.params.id);
    if (!challenge) {
      return res.status(404).json({ message: 'Challenge not found' });
    }
    await UserChallengeProgress.deleteMany({ challengeId: req.params.id });
    res.json({ message: 'Challenge removed successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get community challenges leaderboard ranked by highest number of completed challenges
// @route   GET /api/rewards/challenges/leaderboard
// @access  Private / Admin
exports.getChallengesLeaderboard = async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const rows = await UserChallengeProgress.aggregate([
      { $match: { status: { $in: ['completed', 'claimed'] } } },
      {
        $group: {
          _id: '$userId',
          completions: { $sum: 1 },
          lastCompletedAt: { $max: '$completedAt' },
        },
      },
      { $sort: { completions: -1, lastCompletedAt: 1 } },
      { $limit: limit },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          userId: '$_id',
          name: { $ifNull: ['$user.name', 'Customer'] },
          email: { $ifNull: ['$user.email', ''] },
          profileImage: { $ifNull: ['$user.profileImage', ''] },
          completions: 1,
          lastCompletedAt: 1,
        },
      },
    ]);

    const leaderboard = rows.map((row, idx) => ({
      rank: idx + 1,
      ...row,
    }));

    res.status(200).json({ success: true, count: leaderboard.length, data: leaderboard });
  } catch (err) {
    next(err);
  }
};