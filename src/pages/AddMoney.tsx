import { useState, useEffect } from 'react';
import {
  ChevronLeft,
  Loader2,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Copy,
  Check,
  Smartphone,
  Building2,
} from 'lucide-react';
import { Page } from '../types';
import { db, auth, handleFirestoreError, OperationType } from '../lib/firebase';
import { collection, serverTimestamp, addDoc } from 'firebase/firestore';
import { paymentService, NepalRemoteMethodConfig } from '../services/paymentService';
import {
  NEPAL_PAYMENT_METHODS,
  NepalMethodId,
  getNepalMethod,
} from '../utils/nepalPayments';
import SafeImage from '../components/SafeImage';

interface AddMoneyProps {
  onPageChange: (page: Page) => void;
}

export default function AddMoney({ onPageChange }: AddMoneyProps) {
  const [amount, setAmount] = useState('100');
  const [loading, setLoading] = useState(false);
  const [nepalMethod, setNepalMethod] = useState<NepalMethodId>('esewa');
  const [nepalConfigs, setNepalConfigs] = useState<Record<NepalMethodId, NepalRemoteMethodConfig> | null>(null);
  const [senderAccount, setSenderAccount] = useState('');
  const [referenceId, setReferenceId] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{ method: string; amount: number; referenceId: string } | null>(null);

  const presetAmounts = ['50', '100', '200', '500', '1000'];

  const numericAmount = parseInt(amount, 10);
  const isAmountValid = !isNaN(numericAmount) && numericAmount >= 10 && numericAmount <= 50000;
  const isBelowMin = !isNaN(numericAmount) && numericAmount > 0 && numericAmount < 10;
  const isAboveMax = !isNaN(numericAmount) && numericAmount > 50000;

  const selectedMeta = getNepalMethod(nepalMethod) || NEPAL_PAYMENT_METHODS[0];
  const selectedConfig = nepalConfigs?.[nepalMethod];
  const isAutoGatewayMode = Boolean(selectedConfig?.gatewayReady && selectedMeta.supportsAutoGateway);

  useEffect(() => {
    const fetchNepalConfig = async () => {
      try {
        const cfg = await paymentService.getNepalConfig();
        setNepalConfigs(cfg.methods);
      } catch (err) {
        console.warn('[AddMoney] Failed to load Nepal payment config:', err);
      }
    };
    fetchNepalConfig();
  }, []);

  const handleDeposit = async () => {
    if (!auth.currentUser) {
      setErrorMsg('Please sign in to add coins.');
      return;
    }
    if (!isAmountValid) {
      setErrorMsg('Please enter an amount between NPR 10 and NPR 50,000.');
      return;
    }

    setErrorMsg(null);
    setSuccessInfo(null);
    setLoading(true);

    try {
      // Automated gateway checkout when API keys are configured on backend
      if (isAutoGatewayMode && nepalMethod === 'esewa') {
        const order = await paymentService.initiateEsewaDeposit(numericAmount, auth.currentUser.uid);
        if (order.formUrl && order.fields) {
          paymentService.submitEsewaForm(order.formUrl, order.fields);
          return;
        }
      }

      if (isAutoGatewayMode && nepalMethod === 'khalti') {
        const order = await paymentService.initiateKhaltiDeposit(numericAmount, auth.currentUser.uid, {
          name: auth.currentUser.displayName || 'Khel Galli Player',
        });
        if (order.payment_url) {
          window.location.href = order.payment_url;
          return;
        }
      }

      // Direct Nepal wallet / bank transfer submission for verification
      const cleanSender = senderAccount.trim();
      const cleanRef = referenceId.trim();
      if (!cleanSender) {
        setErrorMsg(`Please enter your ${selectedMeta.accountLabel}.`);
        return;
      }
      if (cleanRef.length < 4) {
        setErrorMsg('Please enter a valid Transaction / Reference ID from your payment receipt.');
        return;
      }

      await addDoc(collection(db, 'transactions'), {
        userId: auth.currentUser.uid,
        type: 'deposit',
        amount: numericAmount,
        currency: 'NPR',
        status: 'pending',
        gateway: nepalMethod,
        paymentMethod: selectedMeta.name,
        senderAccount: cleanSender,
        referenceId: cleanRef,
        title: `Deposit via ${selectedMeta.name}`,
        createdAt: serverTimestamp(),
      });

      setSuccessInfo({
        method: selectedMeta.name,
        amount: numericAmount,
        referenceId: cleanRef,
      });
      setSenderAccount('');
      setReferenceId('');
    } catch (error: any) {
      console.error('[AddMoney] Error:', error);
      setErrorMsg(error?.message || 'Could not submit payment request. Please try again.');
      if (error?.code?.startsWith('permission-denied') || error?.code?.startsWith('unavailable')) {
        handleFirestoreError(error, OperationType.CREATE, 'transactions');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCopyMerchantId = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // ignore clipboard errors inside restricted iframes
    }
  };

  const handleQuickAmountClick = (val: string) => {
    setAmount(val);
    setErrorMsg(null);
  };

  const handleClear = () => {
    setAmount('');
    setErrorMsg(null);
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb] text-neutral-900 pb-20 max-w-lg mx-auto select-none relative">
      {/* HEADER */}
      <header className="sticky top-0 z-30 bg-[#0a1835] text-white shadow-lg border-b border-[#182a52] px-4 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => onPageChange(Page.WALLET)}
            className="p-1 -ml-1 text-white hover:bg-white/10 rounded-full transition-colors active:scale-95 flex items-center justify-center"
            aria-label="Back to Wallet"
          >
            <ChevronLeft size={24} className="stroke-[2.5]" />
          </button>
          <h1 className="text-base sm:text-lg font-black tracking-wide">
            Add Coins
          </h1>
        </div>

        <div className="flex items-center gap-1 bg-white/10 px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wider uppercase text-emerald-300 border border-emerald-400/20">
          <ShieldCheck size={12} className="text-emerald-400" />
          <span>NPR Secure</span>
        </div>
      </header>

      <div className="p-4 sm:p-5 space-y-4">
        {/* NEPAL PAYMENT METHOD SELECTOR */}
        <div className="grid grid-cols-2 gap-2.5">
          {NEPAL_PAYMENT_METHODS.map((method) => {
            const isSelected = nepalMethod === method.id;
            const remoteCfg = nepalConfigs?.[method.id];
            return (
              <button
                key={method.id}
                type="button"
                onClick={() => {
                  setNepalMethod(method.id);
                  setErrorMsg(null);
                  setSuccessInfo(null);
                }}
                className={`p-3 rounded-2xl border text-left transition-all active:scale-[0.98] ${
                  isSelected
                    ? `${method.accentBg} ${method.accentBorder} ring-2 ring-offset-1 ring-current/15 shadow-sm`
                    : 'bg-white border-neutral-200/90 hover:border-neutral-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className={`w-7 h-7 rounded-lg ${method.badgeColor} text-white flex items-center justify-center shrink-0`}>
                    {method.id === 'fonepay' ? <Building2 size={14} /> : <Smartphone size={14} />}
                  </span>
                  {remoteCfg?.gatewayReady && (
                    <span className="text-[9px] font-black uppercase tracking-wider text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                      Auto
                    </span>
                  )}
                </div>
                <p className="text-xs font-black text-neutral-900 leading-tight">{method.name}</p>
                <p className="text-[10px] font-semibold text-neutral-500 mt-0.5 line-clamp-1">{method.tagline}</p>
              </button>
            );
          })}
        </div>

        {/* AMOUNT SECTION (NPR) */}
        <div className="pt-1">
          <div className="flex items-center gap-2 pb-2 border-b-2 border-slate-200">
            <span className="text-lg leading-none select-none">💵</span>
            <h3 className="text-xs sm:text-sm font-bold text-slate-500 tracking-tight">
              Amount (Min: Rs. 10 | Max: Rs. 50,000)
            </h3>
          </div>

          <div className="mt-3 bg-white border border-neutral-200/90 rounded-2xl p-3 sm:p-4 shadow-xs flex items-center justify-between focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20 transition-all">
            <div className="flex items-center gap-2 flex-1">
              <span className="text-lg sm:text-xl font-black text-neutral-800">Rs.</span>
              <input
                type="number"
                placeholder="Enter NPR amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-transparent text-xl sm:text-2xl font-black text-neutral-900 placeholder:text-neutral-300 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
            </div>
            {amount && (
              <button
                onClick={handleClear}
                className="text-xs font-bold text-neutral-400 hover:text-neutral-600 px-2 py-1 bg-neutral-100 rounded-lg"
              >
                Clear
              </button>
            )}
          </div>

          {isBelowMin && (
            <p className="text-[11px] font-bold text-red-500 mt-1.5 flex items-center gap-1 pl-1">
              <AlertCircle size={13} />
              <span>Minimum deposit amount is Rs. 10</span>
            </p>
          )}
          {isAboveMax && (
            <p className="text-[11px] font-bold text-red-500 mt-1.5 flex items-center gap-1 pl-1">
              <AlertCircle size={13} />
              <span>Maximum deposit amount is Rs. 50,000</span>
            </p>
          )}
        </div>

        {/* QUICK AMOUNT BUTTONS */}
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
          {presetAmounts.map((preset) => {
            const isSelected = amount === preset;
            return (
              <button
                key={preset}
                onClick={() => handleQuickAmountClick(preset)}
                className={`py-3 sm:py-3.5 px-2 rounded-xl text-xs sm:text-sm font-black transition-all active:scale-95 shadow-xs border ${
                  isSelected
                    ? `${selectedMeta.accentBg} ${selectedMeta.accentBorder} ${selectedMeta.accentText} ring-2 ring-current/15`
                    : 'bg-white border-neutral-200/90 text-neutral-900 hover:border-neutral-300'
                }`}
              >
                Rs. {preset}
              </button>
            );
          })}

          <button
            onClick={handleClear}
            className="py-3 sm:py-3.5 px-2 rounded-xl text-xs sm:text-sm font-black bg-white border border-neutral-200/90 text-neutral-900 hover:border-neutral-300 active:scale-95 shadow-xs transition-all"
          >
            Clear
          </button>
        </div>

        {/* DIRECT TRANSFER DETAILS */}
        {!isAutoGatewayMode && (
          <div className="bg-white border border-neutral-200/90 rounded-2xl p-4 shadow-xs space-y-3.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-black uppercase tracking-wider text-neutral-800">
                {selectedMeta.name} Transfer Details
              </h4>
              <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                Manual Verify
              </span>
            </div>

            {selectedConfig?.walletId ? (
              <div className={`p-3 rounded-xl border ${selectedMeta.accentBg} ${selectedMeta.accentBorder} flex items-center justify-between gap-2`}>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                    {selectedConfig.accountName || `Send to ${selectedMeta.name} ID`}
                  </p>
                  <p className="text-sm font-black text-neutral-900 font-mono truncate select-all">
                    {selectedConfig.walletId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyMerchantId(selectedConfig.walletId)}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 text-neutral-700 text-[11px] font-bold flex items-center gap-1 hover:bg-neutral-50 shrink-0"
                >
                  {copiedId ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                  <span>{copiedId ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/80 text-[11px] font-medium text-amber-900 leading-snug">
                Merchant {selectedMeta.name} wallet ID is not configured yet. Admins can set it in <span className="font-bold">Admin → Payment Gateways → {selectedMeta.name}</span>.
              </div>
            )}

            {selectedConfig?.qrImageUrl && (
              <div className="flex flex-col items-center p-3 bg-neutral-50 border border-neutral-200 rounded-xl">
                <SafeImage
                  src={selectedConfig.qrImageUrl}
                  alt={`${selectedMeta.name} QR Code`}
                  className="w-44 h-44 object-contain rounded-lg bg-white p-1 border border-neutral-200"
                />
                <p className="text-[10px] font-bold text-neutral-500 mt-2">
                  Scan to pay NPR {isAmountValid ? numericAmount.toLocaleString() : '0'}
                </p>
              </div>
            )}

            <div className="space-y-2.5">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-neutral-500 mb-1">
                  Your {selectedMeta.accountLabel}
                </label>
                <input
                  type="text"
                  value={senderAccount}
                  onChange={(e) => setSenderAccount(e.target.value)}
                  placeholder={selectedMeta.accountPlaceholder}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-neutral-50 text-sm font-bold text-neutral-900 placeholder:text-neutral-400 outline-none focus:bg-white focus:border-neutral-400 transition-colors"
                />
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-neutral-500 mb-1">
                  Transaction / Reference ID
                </label>
                <input
                  type="text"
                  value={referenceId}
                  onChange={(e) => setReferenceId(e.target.value)}
                  placeholder="Enter TXN / Ref ID from receipt"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-neutral-50 text-sm font-bold font-mono text-neutral-900 placeholder:text-neutral-400 placeholder:font-sans outline-none focus:bg-white focus:border-neutral-400 transition-colors"
                />
              </div>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-start gap-2">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successInfo && (
          <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-2">
            <div className="flex items-center gap-2 font-black text-xs uppercase tracking-wider text-emerald-700">
              <CheckCircle2 size={16} />
              <span>Payment Request Submitted</span>
            </div>
            <p className="text-xs font-medium leading-relaxed">
              Your <strong>{successInfo.method}</strong> deposit of <strong>Rs. {successInfo.amount.toLocaleString()}</strong> is pending verification. Ref ID: <span className="font-mono font-bold">{successInfo.referenceId}</span>.
            </p>
            <button
              type="button"
              onClick={() => onPageChange(Page.WALLET)}
              className="mt-1 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black uppercase tracking-wider hover:bg-emerald-700 transition-colors"
            >
              View Wallet History
            </button>
          </div>
        )}

        {/* MAIN CTA */}
        <div className="pt-1">
          <button
            onClick={handleDeposit}
            disabled={loading || !isAmountValid}
            className={`w-full py-4 sm:py-4.5 ${selectedMeta.buttonBg} ${selectedMeta.buttonHover} active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 text-white rounded-xl sm:rounded-2xl font-black text-sm sm:text-base uppercase tracking-wider shadow-lg transition-all flex items-center justify-center gap-2`}
          >
            {loading ? (
              <>
                <Loader2 className="animate-spin" size={18} />
                <span>PROCESSING...</span>
              </>
            ) : isAutoGatewayMode ? (
              <span>PAY Rs. {numericAmount} WITH {selectedMeta.name}</span>
            ) : (
              <span>SUBMIT {selectedMeta.name} DEPOSIT</span>
            )}
          </button>
        </div>

        {/* SAFETY CARD */}
        <div className="bg-white border border-neutral-200/90 rounded-2xl sm:rounded-3xl p-5 sm:p-6 shadow-xs space-y-3.5">
          {[
            ...selectedMeta.instructions,
            'All wallet balances and prizes are in Nepalese Rupees (NPR).',
            'Contact support with your Reference ID if a transfer is delayed.',
          ].map((text, idx) => (
            <div key={idx} className="flex items-start gap-3">
              <span className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${selectedMeta.badgeColor}`} />
              <p className="text-xs sm:text-[13px] font-medium text-neutral-700 leading-snug">
                {text}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
