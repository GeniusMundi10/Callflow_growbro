# CallingFlow lead and call-efficacy scoring

CallingFlow now stores two deterministic score families beside the existing transcript and summary.

## Lead temperature

The lead temperature is calculated from two transcript-derived inputs:

| Buying urgency | Above ₹2.5 lakh | ₹50k–₹2.5 lakh | Below ₹50k |
|---|---:|---:|---:|
| Within 15 days | Hot / 100 | Hot / 85 | Hot / 70 |
| Within 1 month | Hot / 85 | Warm / 65 | Warm / 50 |
| After 1 month | Warm / 65 | Cold / 40 | Cold / 25 |

If either input is unknown, the score is `0` and the temperature is `unknown`. The model may extract the two inputs, but the matrix and final score are calculated in code.

## Call efficacy

The analyzer evaluates each metric once with `hit`, `missed`, `not_applicable`, or `negative`, plus short transcript-grounded evidence and confidence.

- Mandatory metrics: Knowledge impartation (`KI`) and relevant upselling (`UP`).
- Optional metrics: price justification (`PJ`), negotiations (`NEG`), references (`ECR`), similar products/state/industry, case studies, subtle fear expansion, legal-padded benefits, language matching, confidence inducement, dead air/senior help, documentation assurance, and impatient/rude tone.
- Trigger metrics are `not_applicable` when the situation never arose. They are `hit` when it arose and was handled, otherwise `missed`.
- Behavioral metrics are `hit` unless there is clear negative evidence; negative behavior is never invented from silence.

The score follows the reference configuration:

```text
weighted_raw = sum(hit weight) - 2 × sum(negative weight)
composite = max(0, weighted_raw / applicable_weighted_max × 100)
mandatory_subscore = mandatory_hits / mandatory_applicable × 100
optional_subscore = optional_hits / optional_applicable × 100
optional_hit_rate = optional_hits / (optional_hits + optional_missed)
```

Mandatory metrics have weight `3`; optional metrics have weight `1`. A call passes the efficacy gate only when all mandatory metrics are not missed, there are no negative flags, and optional hit rate is at least 50%. `not_applicable` is excluded from denominators.

## UI

The shared Admin and Sales Agent call-intelligence panel now contains:

- **Lead score** — temperature, score, urgency, revenue band, and reason.
- **Call efficacy** — composite score, mandatory/optional subscores, penalties, gate result, and metric evidence.
- **Coaching** — coaching summary, improvement areas, and recommended actionables.
- Existing **Call details**, **Transcript**, and **Summary** tabs.

All new fields are telephony-only columns on `public.telephony_call_analyses`; CRM tables are not modified.

Completed historical transcripts that do not yet have `metric_evaluations` are picked up by the existing protected analytics worker. They are re-analyzed from the stored transcript, not re-transcribed, and new recordings receive the scoring in the same analysis pass.
