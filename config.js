// 1) Fill these two values from Supabase → Project Settings → API (Data API / API Keys).
//    The "anon public" key is safe here: the database only lets signed-in users read or write (see supabase_setup.sql).
// 2) Put the same project address in netlify.toml (the line under [[redirects]]).
// Leave the two values empty to run in demo mode (no login, nothing saved).
window.EB_CONFIG = {
  SUPABASE_URL: '',        // e.g. 'https://abcdefghijklmnop.supabase.co'
  SUPABASE_ANON_KEY: '',   // long key starting with eyJ…
  // Many Indian networks (Jio, Airtel, ACT, office firewalls) block *.supabase.co.
  // true = the browser talks only to this Netlify site, and Netlify forwards to Supabase (see netlify.toml).
  ROUTE_VIA_NETLIFY: true,
};
