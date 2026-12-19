import { auth, db } from '../lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, query, where, getDocs, onSnapshot } from 'firebase/firestore';
import { PaymentGateway } from '../types';
import { NepalMethodId } from '../utils/nepalPayments';

export interface NepalRemoteMethodConfig {
  id: NepalMethodId;
  name: string;
  mode: 'gateway' | 'manual';
  gatewayReady: boolean;
  walletId: string;
  accountName: string;
  qrImageUrl: string;
}

class PaymentService {
  private activeGateway: PaymentGateway | null = null;
  private unsubscriber: (() => void) | null = null;
  private authUnsubscriber: (() => void) | null = null;

  constructor() {
    this.init();
  }

  private init() {
    // Only subscribe to paymentSettings once the user is signed in (matches firestore.rules)
    this.authUnsubscriber = onAuthStateChanged(auth, (firebaseUser) => {
      if (this.unsubscriber) {
        this.unsubscriber();
        this.unsubscriber = null;
      }

      if (!firebaseUser) {
        this.activeGateway = null;
        return;
      }

      const q = query(collection(db, 'paymentSettings'), where('isActive', '==', true));
      this.unsubscriber = onSnapshot(
        q,
        (snapshot) => {
          if (!snapshot.empty) {
            const data = snapshot.docs[0].data() as PaymentGateway;
            this.activeGateway = { ...data, id: snapshot.docs[0].id };
          } else {
            this.activeGateway = null;
          }
        },
        (error) => {
          this.activeGateway = null;
          console.warn('[PaymentService] Unable to read paymentSettings:', error.message);
        }
      );
    });
  }

  public getActiveGateway(): PaymentGateway | null {
    return this.activeGateway;
  }

  public async getActiveGatewayAsync(): Promise<PaymentGateway | null> {
    if (this.activeGateway) return this.activeGateway;
    if (!auth.currentUser) return null;

    try {
      const q = query(collection(db, 'paymentSettings'), where('isActive', '==', true));
      const snap = await getDocs(q);

      if (!snap.empty) {
        const data = snap.docs[0].data() as PaymentGateway;
        this.activeGateway = { ...data, id: snap.docs[0].id };
        return this.activeGateway;
      }
    } catch (error: any) {
      console.warn('[PaymentService] Failed to fetch active gateway:', error?.message || error);
    }

    return null;
  }

  public async getNepalConfig(): Promise<{
    currency: 'NPR';
    methods: Record<NepalMethodId, NepalRemoteMethodConfig>;
  }> {
    const res = await fetch('/api/nepal/config');
    if (!res.ok) {
      throw new Error('Unable to load Nepal payment configuration');
    }
    const data = await res.json();
    return {
      currency: 'NPR',
      methods: data.methods,
    };
  }

  public async initiateEsewaDeposit(amount: number, userId: string) {
    const res = await fetch('/api/nepal/esewa/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, userId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err: any = new Error(data.error || 'Failed to initiate eSewa payment');
      err.code = data.code;
      throw err;
    }
    return { type: 'esewa', ...data };
  }

  public submitEsewaForm(formUrl: string, fields: Record<string, string>) {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = formUrl;
    form.target = '_self';

    Object.entries(fields).forEach(([key, value]) => {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = key;
      input.value = String(value);
      form.appendChild(input);
    });

    document.body.appendChild(form);
    form.submit();
    document.body.removeChild(form);
  }

  public async initiateKhaltiDeposit(
    amount: number,
    userId: string,
    customer?: { name?: string; phone?: string }
  ) {
    const res = await fetch('/api/nepal/khalti/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount,
        userId,
        name: customer?.name,
        phone: customer?.phone,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err: any = new Error(data.error || 'Failed to initiate Khalti payment');
      err.code = data.code;
      throw err;
    }
    return { type: 'khalti', ...data };
  }

  public dispose() {
    if (this.authUnsubscriber) {
      this.authUnsubscriber();
      this.authUnsubscriber = null;
    }
    if (this.unsubscriber) {
      this.unsubscriber();
      this.unsubscriber = null;
    }
  }
}

export const paymentService = new PaymentService();
