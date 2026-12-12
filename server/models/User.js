const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const USER_ROLES = Object.freeze(['student', 'staff', 'admin']);
const BCRYPT_SALT_ROUNDS = 12;
const BCRYPT_HASH_REGEX = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeSerializedUser(_doc, ret) {
  delete ret.passwordHash;
  delete ret.__v;
  return ret;
}

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required.'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters long.'],
      maxlength: [100, 'Name cannot exceed 100 characters.'],
    },
    email: {
      type: String,
      required: [true, 'Email is required.'],
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: [254, 'Email cannot exceed 254 characters.'],
      match: [EMAIL_REGEX, 'Please provide a valid email address.'],
    },
    passwordHash: {
      type: String,
      required: [true, 'Password is required.'],
      select: false,
    },
    role: {
      type: String,
      enum: {
        values: USER_ROLES,
        message: 'Role must be one of: student, staff, admin.',
      },
      default: 'student',
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: { transform: sanitizeSerializedUser },
    toObject: { transform: sanitizeSerializedUser },
  }
);

userSchema.statics.ROLES = USER_ROLES;

/**
 * Hashes passwordHash with bcryptjs before persisting if it was modified
 * and is not already a valid bcrypt hash.
 */
userSchema.pre('save', async function hashPasswordBeforeSave() {
  if (!this.isModified('passwordHash')) {
    return;
  }

  if (typeof this.passwordHash !== 'string' || this.passwordHash.length === 0) {
    throw new Error('Password is required.');
  }

  if (BCRYPT_HASH_REGEX.test(this.passwordHash)) {
    return;
  }

  if (this.passwordHash.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }

  this.passwordHash = await bcrypt.hash(this.passwordHash, BCRYPT_SALT_ROUNDS);
});

/**
 * Compares a plaintext candidate password against the stored bcrypt hash.
 * Requires the document to be queried with `.select('+passwordHash')`.
 */
userSchema.methods.comparePassword = async function comparePassword(candidatePassword) {
  if (typeof candidatePassword !== 'string' || candidatePassword.length === 0) {
    return false;
  }

  if (!this.passwordHash) {
    throw new Error(
      'Password hash is not loaded on this User document. Query with .select("+passwordHash") before verifying.'
    );
  }

  return bcrypt.compare(candidatePassword, this.passwordHash);
};

const User = mongoose.models.User || mongoose.model('User', userSchema);

module.exports = User;
