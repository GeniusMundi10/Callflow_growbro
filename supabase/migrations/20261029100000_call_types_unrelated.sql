-- Splits the old catch-all "Wrong number" call type into three:
--   wrong_number   misdialled or the wrong person
--   unrelated      the call has nothing to do with ELT's business (elevator, parcels, a mistaken call)
--   not_interested the right person, who says they have no requirement or declines: a real conversation, so it counts and gets a recommended action
-- Not a destructive change: existing tags keep their meaning until the 61 "wrong number" calls are re-tagged.

insert into public.call_tag_defs (dimension, key, label, description, sort) values
  ('call_type', 'unrelated',      'Unrelated',      'The call has nothing to do with ELT''s business: asking for a floor or lift, parcels or goods, a mistaken call about something else.', 55),
  ('call_type', 'not_interested', 'Not interested', 'The right person for an enquiry or follow-up who says they have no requirement, is not interested, or declines. A real conversation.', 35)
on conflict (dimension, key) do nothing;

update public.call_tag_defs set description = 'Misdialled number or the wrong person: the caller or the person who answered is not who the call was meant for.' where dimension = 'call_type' and key = 'wrong_number';
