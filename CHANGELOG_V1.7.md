# v1.7 (2026-10-27)

- Full functional audit over v1.6, including mobile, bookings, memberships, operations and marketing.
- Accurate server save feedback, invalid schedule/customer/payment/membership validation.
- Defense-in-depth PostgreSQL shop_state trigger migration 006, requiring real Supabase staging validation.
- Cloudflare Pages content security policy; SW cache v170.
- New regression tests and launch gate document; no external AI/PG/Kakao/search connection claimed.
