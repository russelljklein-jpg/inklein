/**
 * Public settings for the live site. Safe to publish: the publishable key only reaches what each signed-in
 * student's row-level security allows. Secrets (Google client secret, Gemini key) live only in Supabase.
 */
export const LIVE = {
  supabaseUrl: 'https://ngntzhggijbnypraskis.supabase.co',
  supabaseKey: 'sb_publishable_oswqsPeHMNczRtd48istYw_OPkNQ9fK',
  googleClientId: '369239719481-a4i56k52egarhf7aosb78d5kklc18tro.apps.googleusercontent.com',
};

/** Where students reach a person. */
export const SUPPORT_EMAIL = 'support@inklein.app';
