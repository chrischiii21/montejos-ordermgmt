// Auto-generated type definitions matching the Supabase schema.
// Regenerate with: npx supabase gen types typescript --project-id YOUR_PROJECT_ID

export type Database = {
  public: {
    Tables: {
      orders: {
        Row: {
          id: string;
          created_at: string;
          date: string;
          customer: string;
          address: string;
          contact: string;
          delivery_date_time: string | null;
          fulfillment_type: 'Pickup' | 'Meetup' | 'Delivery' | null;
          status: 'Pending' | 'Preparing' | 'Completed' | 'Cancelled';
          total: number;
          downpayment: number;
          balance: number;
          note: string | null;                  // owner-only (the customer's FB name before they fill in the link)
          customer_note: string | null;         // customer's note / special requests, from the order link
          delivery_fee: number;
          facebook_name: string | null;
          email: string | null;                 // optional; for the receipt and reminders
          // Payment proof from the order link (scripts/add-payment-proof.sql, src/lib/payment-proof.ts)
          payment_proof_path: string | null;    // screenshot in the payment-proofs bucket; null once cleaned up
          payment_proof_amount: number | null;  // amount the customer says they sent
          payment_proof_at: string | null;      // when they uploaded it
          payment_confirmed_at: string | null;  // when the shop confirmed it (sets downpayment)
          downpayment_required: boolean;        // false = suki / arranged: customer may submit without a screenshot
        };
        Insert: Omit<Database['public']['Tables']['orders']['Row'], 'created_at' | 'email' | 'customer_note' | 'payment_proof_path' | 'payment_proof_amount' | 'payment_proof_at' | 'payment_confirmed_at' | 'downpayment_required'> &
          Partial<Pick<Database['public']['Tables']['orders']['Row'], 'email' | 'customer_note' | 'payment_proof_path' | 'payment_proof_amount' | 'payment_proof_at' | 'payment_confirmed_at' | 'downpayment_required'>>;
        Update: Partial<Database['public']['Tables']['orders']['Insert']>;
      };
      order_items: {
        Row: {
          id: string;
          order_id: string;
          name: string;
          quantity: number;
          price: number;
          total: number;
          custom_inclusions: string[] | null;
        };
        Insert: Omit<Database['public']['Tables']['order_items']['Row'], 'id'>;
        Update: Partial<Database['public']['Tables']['order_items']['Insert']>;
      };
      // What was already sent to each order's customer, so nothing is sent twice.
      order_notifications: {
        Row: {
          id: number;
          order_id: string;
          channel: 'email';
          kind: string;               // 'confirmation' | 'reminder' | 'completed' | 'cancelled' …
          sent_at: string;
        };
        Insert: Omit<Database['public']['Tables']['order_notifications']['Row'], 'id' | 'sent_at'>;
        Update: Partial<Database['public']['Tables']['order_notifications']['Insert']>;
      };
      // Live Kitchen checklist: one row per dish ticked as ready (scripts/add-prep-checks.sql).
      order_prep_checks: {
        Row: {
          order_id: string;
          item_key: string;           // from src/lib/prep-checklist.ts
          checked_at: string;
        };
        Insert: Omit<Database['public']['Tables']['order_prep_checks']['Row'], 'checked_at'>;
        Update: Partial<Database['public']['Tables']['order_prep_checks']['Insert']>;
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: {
      order_status: 'Pending' | 'Preparing' | 'Completed' | 'Cancelled';
      fulfillment_type: 'Pickup' | 'Meetup' | 'Delivery';
    };
  };
};

// Convenience types
export type Order = Database['public']['Tables']['orders']['Row'];
export type OrderItem = Database['public']['Tables']['order_items']['Row'];
export type OrderStatus = Database['public']['Enums']['order_status'];
export type FulfillmentType = Database['public']['Enums']['fulfillment_type'];
