alter table public.telephony_routes drop constraint telephony_routes_website_number_format;
alter table public.telephony_routes add constraint telephony_routes_website_number_format check(website_number is null or website_number ~ '^\+91[1-9][0-9]{9}$');
