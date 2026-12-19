import { useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  ShieldAlert,
  Loader2,
  ShieldCheck,
  Smartphone,
  Building2,
  AlertCircle,
} from 'lucide-react';
import { Page, User } from '../types';
import { db, auth, handleFirestoreError, OperationType } from '../lib/firebase';
import { doc, increment, runTransaction, collection, serverTimestamp } from 'firebase/firestore';
import {
  NEPAL_PAYMENT_METHODS,
  NepalMethodId,
  getNepalMethod,
} from '../utils/nepalPayments';

interface WithdrawProps {
  user: User;
  onPageChange: (page: Page) => void;
}

export default function Withdraw({ user, onPageChange }: WithdrawProps) {
  const [amount, setAmount] = useState('500');
  const [loading, setLoading] = useState(false);
  const [nepalMethod, setNepalMethod] = useState<NepalMethodId>('esewa');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolder, setAccountHolder] = useState(user.username || '');
  const [bankName, setBankName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const numericAmount = parseInt(amount, 10);
  const isAmountValid =
    !isNaN(numericAmount) && numericAmount >= 100 && numericAmount <= (user.wallet?.winnings || 0);
  const selectedMeta = getNepalMethod(nepalMethod) || NEPAL_PAYMENT_METHODS[0];

  const handleWithdraw = async () => {
    if (!auth.currentUser || !amount) return;
    setErrorMsg(null);
    const value = parseInt(amount, 10);
    if (isNaN(value) || value < 100 || value > (user.wallet?.winnings || 0)) {
      setErrorMsg('Enter a valid amount (minimum Rs. 100, up to your winnings balance).');
      return;
    }
    if (!accountHolder.trim()) {
      setErrorMsg('Please enter the account holder name.');
      return;
    }
    if (!accountNumber.trim()) {
      setErrorMsg(`Please enter your ${selectedMeta.accountLabel}.`);
      return;
    }
    if (nepalMethod === 'fonepay' && !bankName.trim()) {
      setErrorMsg('Please enter your bank name.');
      return;
    }

    setLoading(true);
    try {
      const userRef = doc(db, 'users', auth.currentUser.uid);
      await runTransaction(db, async (transaction) => {
        const uSnap = await transaction.get(userRef);
        if (!uSnap.exists()) throw new Error('User not found');

        const userData = uSnap.data() as User;
        const currentWinnings = userData.wallet?.winnings || 0;

        if (currentWinnings < value) throw new Error('Insufficient winnings balance');

        transaction.update(userRef, {
          'wallet.winnings': increment(-value),
        });

        const transRef = doc(collection(db, 'transactions'));
        transaction.set(transRef, {
          userId: auth.currentUser!.uid,
          type: 'withdraw',
          amount: value,
          currency: 'NPR',
          status: 'pending',
          gateway: nepalMethod,
          paymentMethod: selectedMeta.name,
          senderAccount: accountNumber.trim(),
          accountHolder: accountHolder.trim(),
          ...(nepalMethod === 'fonepay' ? { bankName: bankName.trim() } : {}),
          title: `Withdrawal via ${selectedMeta.name}`,
          createdAt: serverTimestamp(),
        });
      });
      onPageChange(Page.WALLET);
    } catch (error: any) {
      setErrorMsg(error.message || 'Withdrawal failed');
      handleFirestoreError(error, OperationType.UPDATE, `users/${auth.currentUser.uid}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="pb-24 max-w-lg mx-auto bg-background min-h-screen">
      <div className="px-5 py-8">
        <div className="flex items-center gap-4 mb-8">
          <button
            onClick={() => onPageChange(Page.WALLET)}
            className="p-2.5 bg-neutral-900 border border-neutral-800 rounded-xl text-neutral-500 hover:text-white transition-colors"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="flex flex-col">
            <h2 className="text-xl font-bold tracking-tighter uppercase italic">
              Secure <span className="text-purple-500">Withdrawal</span>
            </h2>
            <div className="flex items-center gap-1.5 mt-0.5">
              <ShieldCheck size={10} className="text-emerald-500" />
              <span className="text-[8px] font-black uppercase tracking-widest text-emerald-500/80">
                Payout via {selectedMeta.name} (NPR)
              </span>
            </div>
          </div>
        </div>

        {/* Withdrawal Card */}
        <section className="bg-neutral-900 border border-neutral-800 rounded-[2.5rem] p-8 mb-8 flex flex-col items-center shadow-2xl relative overflow-hidden">
          <div className="w-16 h-16 bg-purple-500/10 rounded-2xl flex items-center justify-center text-purple-500 mb-6 shadow-xl shadow-purple-500/5 border border-purple-500/10">
            <Banknote size={32} />
          </div>

          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-500 mb-2">
            Available for withdrawal
          </p>
          <h3 className="text-4xl font-black tracking-tighter mb-8 italic">
            Rs. {(user.wallet?.winnings || 0).toLocaleString()}
          </h3>

          <div className="w-full space-y-1.5 text-left mb-2">
            <label className="text-[9px] font-black uppercase tracking-widest text-neutral-600 pl-1">
              Amount to Transfer (NPR)
            </label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-base font-black text-neutral-500 italic">
                Rs.
              </span>
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-black border border-neutral-800 rounded-2xl py-4 pl-12 pr-5 text-xl font-black tracking-tight outline-hidden focus:border-purple-500/40 text-white italic"
                placeholder="0"
              />
            </div>
            <div className="flex justify-between px-2 mt-2">
              <p className="text-[8px] font-black text-neutral-700 uppercase tracking-[0.2em]">
                Min: Rs. 100
              </p>
              <p className="text-[8px] font-black text-neutral-700 uppercase tracking-[0.2em]">
                Max: Rs. 50,000
              </p>
            </div>
          </div>
        </section>

        {/* Nepal Payout Method Selection */}
        <h4 className="text-[9px] font-black uppercase tracking-[0.3em] text-neutral-500 mb-4 pl-1">
          Payout Method
        </h4>

        <div className="space-y-4 mb-8">
          <div className="grid grid-cols-2 gap-2.5">
            {NEPAL_PAYMENT_METHODS.map((method) => {
              const isSelected = nepalMethod === method.id;
              return (
                <button
                  key={method.id}
                  type="button"
                  onClick={() => {
                    setNepalMethod(method.id);
                    setErrorMsg(null);
                  }}
                  className={`p-3.5 rounded-2xl border text-left transition-all flex items-center gap-3 ${
                    isSelected
                      ? 'bg-neutral-900 border-purple-500 shadow-[0_0_16px_rgba(147,51,234,0.18)]'
                      : 'bg-neutral-900/60 border-neutral-800 hover:border-neutral-700'
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-lg ${method.badgeColor} text-white flex items-center justify-center shrink-0`}
                  >
                    {method.id === 'fonepay' ? <Building2 size={15} /> : <Smartphone size={15} />}
                  </span>
                  <span className="text-[11px] font-black uppercase tracking-tight text-white">
                    {method.shortName}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 space-y-3.5">
            <div>
              <label className="block text-[9px] font-black uppercase tracking-widest text-neutral-500 mb-1.5">
                Account Holder Name
              </label>
              <input
                type="text"
                value={accountHolder}
                onChange={(e) => setAccountHolder(e.target.value)}
                placeholder="Full name as registered"
                className="w-full bg-black border border-neutral-800 rounded-xl px-4 py-3 text-xs font-bold text-white outline-none focus:border-purple-500/50"
              />
            </div>

            {nepalMethod === 'fonepay' && (
              <div>
                <label className="block text-[9px] font-black uppercase tracking-widest text-neutral-500 mb-1.5">
                  Bank Name
                </label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="e.g. NIC Asia, Nabil, Global IME"
                  className="w-full bg-black border border-neutral-800 rounded-xl px-4 py-3 text-xs font-bold text-white outline-none focus:border-purple-500/50"
                />
              </div>
            )}

            <div>
              <label className="block text-[9px] font-black uppercase tracking-widest text-neutral-500 mb-1.5">
                {selectedMeta.accountLabel}
              </label>
              <input
                type="text"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder={selectedMeta.accountPlaceholder}
                className="w-full bg-black border border-neutral-800 rounded-xl px-4 py-3 text-xs font-bold font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 mb-6 flex items-start gap-3 text-red-400">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <p className="text-[11px] font-bold leading-snug">{errorMsg}</p>
          </div>
        )}

        {/* Advisory */}
        <div className="bg-neutral-900/40 border border-neutral-800 rounded-2xl p-6 mb-10 flex gap-4">
          <ShieldAlert className="text-neutral-700 shrink-0" size={20} />
          <div className="space-y-1">
            <h5 className="text-[10px] font-black uppercase tracking-widest leading-none text-neutral-400">
              Processing Time
            </h5>
            <p className="text-[9px] text-neutral-600 font-medium leading-relaxed">
              {selectedMeta.name} payouts are sent in Nepalese Rupees (NPR) and typically processed within 24 hours after verification.
            </p>
          </div>
        </div>

        <button
          onClick={handleWithdraw}
          disabled={loading || !isAmountValid}
          className={`w-full h-14 rounded-2xl font-black text-xs uppercase tracking-[0.3em] shadow-2xl flex items-center justify-center gap-3 transition-all ${
            loading || !isAmountValid
              ? 'bg-neutral-900 text-neutral-700 cursor-not-allowed'
              : `${selectedMeta.buttonBg} text-white active:scale-95`
          }`}
        >
          {loading ? (
            <Loader2 className="animate-spin" size={18} />
          ) : (
            `Withdraw via ${selectedMeta.shortName}`
          )}
        </button>
      </div>
    </div>
  );
}
