import mongoose from 'mongoose';

const contactMessageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, lowercase: true, trim: true },
    category: { type: String, enum: ['General', 'Editorial', 'Technical Support', 'Partnerships', 'Correction'], default: 'General' },
    subject: { type: String, required: true, trim: true, minlength: 3, maxlength: 140 },
    message: { type: String, required: true, trim: true, minlength: 10, maxlength: 2000 },
    status: { type: String, enum: ['received', 'reviewed'], default: 'received' }
  },
  { timestamps: true }
);

export const ContactMessage = mongoose.model('ContactMessage', contactMessageSchema);
