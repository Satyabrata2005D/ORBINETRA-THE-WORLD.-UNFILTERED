import { verifySmtpConnection, sendOtpEmail } from '../services/emailService.js';
import { generateOtp } from '../utils/security.js';

const sendIdx = process.argv.indexOf('--send');
const recipient = sendIdx !== -1 ? process.argv[sendIdx + 1] : '';

const status = await verifySmtpConnection();
console.log('SMTP verification:', JSON.stringify(status, null, 2));

if (!status.ok) {
  process.exit(1);
}

if (recipient) {
  const res = await sendOtpEmail({
    to: recipient,
    name: 'ORBINETRA SMTP Check',
    otp: generateOtp(),
    purpose: 'register'
  });
  console.log('Test email sent:', JSON.stringify({ delivered: res.delivered, mode: res.mode, messageId: res.messageId }, null, 2));
}
