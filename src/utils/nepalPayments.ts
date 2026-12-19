export type NepalMethodId = 'esewa' | 'khalti' | 'imepay' | 'fonepay';

export interface NepalPaymentMethod {
  id: NepalMethodId;
  name: string;
  shortName: string;
  tagline: string;
  accentBg: string;
  accentBorder: string;
  accentText: string;
  badgeColor: string;
  buttonBg: string;
  buttonHover: string;
  accountLabel: string;
  accountPlaceholder: string;
  supportsAutoGateway: boolean;
  instructions: string[];
}

export const CURRENCY_CODE = 'NPR';
export const CURRENCY_SYMBOL = 'Rs.';

export function formatNpr(value: number | string | undefined | null): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return `${CURRENCY_SYMBOL} 0`;
  return `${CURRENCY_SYMBOL} ${num.toLocaleString('en-NP')}`;
}

export const NEPAL_PAYMENT_METHODS: NepalPaymentMethod[] = [
  {
    id: 'esewa',
    name: 'eSewa',
    shortName: 'eSewa',
    tagline: 'Digital Wallet • Instant Nepal Pay',
    accentBg: 'bg-emerald-50',
    accentBorder: 'border-emerald-200',
    accentText: 'text-emerald-700',
    badgeColor: 'bg-[#60BB46]',
    buttonBg: 'bg-[#60BB46]',
    buttonHover: 'hover:bg-[#52a33a]',
    accountLabel: 'eSewa ID (Mobile Number)',
    accountPlaceholder: '98XXXXXXXX',
    supportsAutoGateway: true,
    instructions: [
      'Do not press back during payment.',
      'For direct transfer, send exact NPR amount to the eSewa ID shown.',
      'Enter the eSewa Transaction Code / Ref ID from your receipt.',
    ],
  },
  {
    id: 'khalti',
    name: 'Khalti',
    shortName: 'Khalti',
    tagline: 'Wallet, eBanking & SCT / Cards',
    accentBg: 'bg-purple-50',
    accentBorder: 'border-purple-200',
    accentText: 'text-purple-700',
    badgeColor: 'bg-[#5C2D91]',
    buttonBg: 'bg-[#5C2D91]',
    buttonHover: 'hover:bg-[#4c247a]',
    accountLabel: 'Khalti ID (Mobile Number)',
    accountPlaceholder: '98XXXXXXXX',
    supportsAutoGateway: true,
    instructions: [
      'Pay securely using Khalti wallet, eBanking, mobile banking, or cards.',
      'Wait until your transaction gets confirmed.',
      'Keep your Khalti Transaction ID handy for instant confirmation.',
    ],
  },
  {
    id: 'imepay',
    name: 'IME Pay',
    shortName: 'IME Pay',
    tagline: 'Mobile Wallet • Quick Transfer',
    accentBg: 'bg-red-50',
    accentBorder: 'border-red-200',
    accentText: 'text-red-700',
    badgeColor: 'bg-[#E11D48]',
    buttonBg: 'bg-[#E11D48]',
    buttonHover: 'hover:bg-[#be123c]',
    accountLabel: 'IME Pay Wallet Number',
    accountPlaceholder: '98XXXXXXXX',
    supportsAutoGateway: false,
    instructions: [
      'Send exact NPR amount from your IME Pay app to the wallet number shown.',
      'Include your registered username in the payment remarks.',
      'Submit the IME Pay Reference ID to queue verification.',
    ],
  },
  {
    id: 'fonepay',
    name: 'Fonepay / Bank',
    shortName: 'Fonepay',
    tagline: 'QR, ConnectIPS & All Nepal Banks',
    accentBg: 'bg-sky-50',
    accentBorder: 'border-sky-200',
    accentText: 'text-sky-700',
    badgeColor: 'bg-[#0284C7]',
    buttonBg: 'bg-[#0284C7]',
    buttonHover: 'hover:bg-[#0369a1]',
    accountLabel: 'Sender Mobile / Bank Account',
    accountPlaceholder: 'Account No. or 98XXXXXXXX',
    supportsAutoGateway: false,
    instructions: [
      'Scan QR or transfer via ConnectIPS / Mobile Banking to the listed account.',
      'Enter the exact Trace ID / Transaction Reference from your bank receipt.',
      'Wallet balance updates in NPR after payment verification.',
    ],
  },
];

export function getNepalMethod(id: string): NepalPaymentMethod | undefined {
  return NEPAL_PAYMENT_METHODS.find((m) => m.id === id);
}
