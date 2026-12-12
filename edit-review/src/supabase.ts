import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config';

// Its own storageKey. kyc-document-review uses 'en4-kyc-review-auth' and both
// panels are served from admin.en4tainment.com, so a shared key would have one
// extension's sign-out tear down the other's session mid-review.
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    storageKey: 'en4-edit-review-auth',
  },
});
