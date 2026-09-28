// 這兩個值本來就會公開在網頁上（Supabase 的設計即是如此），資料安全靠資料庫的 RLS 規則把關。
// 千萬不要把 service_role / sb_secret_ 開頭的金鑰放進這裡。
window.CRM_CONFIG = {
  SUPABASE_URL: "https://ybrwvnotpdygxmbkzixz.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "請貼上 Supabase 後台 Settings → API Keys 的 Publishable key（sb_publishable_ 開頭）",
  EMAIL_DOMAIN: "rdcrm.example.com", // 要跟 tools/create_auth_users.py 一致
};
