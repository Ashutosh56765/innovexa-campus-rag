const User = require('../models/User');
const AppError = require('../utils/AppError');
const { signAccessToken } = require('../utils/jwt');

function formatUserResponse(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

/**
 * POST /api/auth/register
 * Registers a new student account, hashes the password via User model,
 * issues a JWT, and returns the created user and token.
 */
async function register(req, res, next) {
  try {
    const { name, email, password } = req.body;

    const existingUser = await User.findOne({ email }).select('_id').lean();
    if (existingUser) {
      return next(
        new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.')
      );
    }

    // Public registration is strictly locked to the student role.
    const user = await User.create({
      name,
      email,
      passwordHash: password,
      role: 'student',
    });

    const token = signAccessToken(user);

    return res.status(201).json({
      success: true,
      message: 'Authentication successful',
      data: {
        user: formatUserResponse(user),
        token,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/login
 * Verifies user credentials and returns the authenticated user and JWT.
 */
async function login(req, res, next) {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user) {
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'));
    }

    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'));
    }

    const token = signAccessToken(user);

    return res.status(200).json({
      success: true,
      message: 'Authentication successful',
      data: {
        user: formatUserResponse(user),
        token,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/auth/me
 * Returns the currently authenticated user's profile without passwordHash or token.
 */
async function getMe(req, res, next) {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.'));
    }

    return res.status(200).json({
      success: true,
      message: 'Authenticated user retrieved',
      data: {
        user: formatUserResponse(user),
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  register,
  login,
  getMe,
};
