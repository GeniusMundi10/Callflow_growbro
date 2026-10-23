// Condensed ELT sales-training context for the call-analysis LLM.
// Source: ELT internal training decks (internal; committed to the repo so Vercel can build it). Not wired into any prompt yet.
// Rule for editors: only facts from the decks; anything missing says "not in training material".
// Mirror: docs/elt-sales-context.md (generated from these constants; edit here, then regenerate).

export const ELT_ABOUT = `ABOUT ELT (figures ELT agents may quote; taken from the cosmetics sales deck, not independently verified)
ELT Corporate Pvt. Ltd., New Delhi, regulatory and market-access consultancy: CDSCO (medical devices, cosmetics), BIS, Legal Metrology, EPR, FSSAI, AEO. Part of a three-firm group: ELT Corporate, ELT Law Partners LLP (advocates), Nidhi Jindal & Associates (chartered accountants). Agents may cite: 15+ years, 500+ clients, 2000+ projects; ex-CDSCO professionals; in-house legal counsel (Supreme Court / Delhi High Court advocates); a single point of contact across CDSCO, BIS, Legal Metrology and EPR; clients in 30+ countries. Treat these as claims an agent may make, not facts to verify from the call.`;

export const ELT_SERVICES = `ELT SERVICES (fees are ELT professional fee excl. GST unless noted; govt fee is separate)
Band key: L=less_than_50k, M=50k_to_2_5_lakhs, A=above_2_5_lakhs. RULE: band = ELT professional fee per deal, bundled services summed, govt fee excluded (<₹50k / ₹50k-2.5L / >₹2.5L). The training itself has no band definition.
MEDICAL DEVICES (CDSCO, IMDR 2017). Intended use -> risk class A/B/C/D -> licence. Import=CLA always; Class A/B mfg + MD42 = State FDA; C/D mfg = CDSCO.
- VRN (Class A non-sterile non-measuring; registration, not licence): ₹5k for 5 products, +₹500/extra (notes: 5-20k by client); govt nil; 1-3 days. L
- MD41->MD42 sell/distribute (State FDA): ₹7-10k online, ~₹50k offline State FDA visit (Delhi/Haryana/NCR/UP); govt ₹3,000; ~30 working days; 5 yrs. L (offline ~M)
- MD14->MD15 import: ₹70-90k (cheat sheet ₹90k) up to 4 products, 1 site, excl. MD42; govt US$1,000-3,000/site + US$ per product; 5-6 months; needs MD42 or 20B/21B first. M
- MD03->MD05 mfg Class A/B, MD07->MD09 Class C/D: ₹1.25L up to 4 products incl. MD13 test licence (MD03 alone 90k-1.5L); govt ₹5k/site+₹500/product (A/B), ₹50k+₹1k (C/D); 6-8 months; notified body audit ₹20-30k/person/day billed to client. M
- QMS/ISO 13485 documentation with audit: ₹1.5L (3-6 months); QMS+MD03 ₹2.5L; QMS+MD07 ₹2.5-3L. M/A. Without audit: ₹20k, 1 week. L
- Loan licence MD04->06 / MD08->10: ₹60-80k up to 4 products, 3-4 months, same govt fee as mfg. M
- Test licences: MD12->13 mfg samples ₹25k (govt ₹500/product, 25-30 days) L; MD16->17 import samples ₹35k (US$100/product, 45-60 days) L.
- MD39->40 testing lab: ₹65k, govt ₹20k. M
- Novel device MD26->27 (govt ₹50k) / MD28->29 IVD (govt ₹25k): ₹1L up to 4 products, 2-3 months. M
- Ethics Committee CT-01->02: ₹80k, govt ₹50k, ~2 months. M. CRO CT-07B->07C (mandatory from 1 Apr 2025): ₹95k, govt ₹5L, 2-3 months. M
- Endorsement/post-approval (mfg): ₹90k-1.5L; import endorsement ₹70-90k. M. Retention every 5 yrs (file 3 months before expiry).
- SaMD software: same routes by class; ELT fee "quote per project" (no number).
LEGAL METROLOGY
- Dealer licence (Sec 23): ₹1.25L, govt ₹3,000 (state-wise actuals), 2-3 weeks. M
- Model approval (Sec 22): ₹25k; lab/govt/sample extra on actuals; 2-4 months. L
- LMPC registration/amendment (Rule 27): ₹10.5k, govt ₹500, 1-2 weeks. L
- Director nomination (Sec 49): ₹15k, 3-5 working days. L
- Notice (show-cause) handling: ₹15k, 100% advance, starts in 5 working days, resolution 2-6 weeks. L
- Sec 19 import licence, Sec 23 manufacturer/repairer licence, website audit, label consultation: fee not in training material.
EPR (CPCB): plastic, used oil, battery, tyre, e-waste ₹15k each; govt ₹10k (tyre ₹25k + ₹0.625/MT); filing ack in 7 working days, certificate 20-40 days. L. End-of-life vehicle ₹25k, govt ~₹1L (AVSF). L. CONFLICT: another deck shows ₹20k-1L ranges by category.
FSSAI: registration ₹2,000; state licence ₹4-6k; central ₹6-8k; Tatkal 7-10 days (Delhi, Assam, Gujarat, J&K, Kerala). L
BIS (ISI/Scheme-I, CRS/Scheme-II, FMCS, Scheme-X, hallmarking/HUID): ELT fee not in training material. Govt/lab cost only: ISI application ₹1,000 + audit ₹7,000/man-day + annual ₹1,000 + marking fee; CRS ~₹28k + GST first model incl. test; FMCS = ISI + overseas audit travel + US$10,000 bank guarantee. Timelines: ISI ~4 months, CRS 4-8 weeks, FMCS 5-7 months. Band: do not infer.
COSMETICS (CDSCO COS-1->COS-2 import; State COS-5->COS-8 mfg; loan COS-6->COS-9): ELT fee not in training material. Govt: import US$1,000/category + US$500/site + US$50/variant; mfg ₹10,000/category (10 items).
AEO customs certificate: deck content is image-only/empty; fee not in training material.
Cross-sell families: Cosmetics importer -> Legal Metrology + EPR; MD15 needs MD42; manufacturing -> MD13 + QMS; LM -> LMPC + label review + website audit for e-commerce sellers.`;

export const ELT_URGENCY = `BUYING URGENCY (the training itself has no deal-stage -> timeline table; the mapping below is an ELT rule, not taught content)
Taught urgency cues: importer with consignment at port = "hottest lead" (BIS deck; honest answer: CRS 4-8 weeks, consignment waits); tender or shipment deadline next month (BIS discovery Q11); client says "urgent / client pressure / jaldi chahiye"; shipment stuck at customs; govt notice received; "I'll share documents today" and payment-close ("once payment is confirmed our documentation team starts") = ready to start.
Taught anti-pattern: fake urgency ("offer today only"), and promising dates ("30 days me ho jayega").
RULE, deal stage -> urgency:
- within_15_days: payment/documents promised today or this week, consignment at port, notice with deadline, quotation accepted.
- within_1_month: quotation sent and under review, tender/launch/import "next month", documents being gathered, factory ready next month.
- after_1_month: exploring, no product or timeline, "will think / later", only price enquiry.`;

export const ELT_METRICS = `WHAT "HIT" LOOKS LIKE (agent quote required; examples are lines from the decks)
KI (knowledge impartation): explains applicability, process, documents, timeline, govt fee, professional fee and possible challenges (the "seven things"). e.g. "MD-14 process 3 main stages me hota hai: Documentation, Filing on CDSCO portal, Query handling. Most delay documentation stage me hota hai." / "Mostly documents foreign manufacturer se: FSC, ISO 13485, CE certificate, DoC, PMF, DMF."
Need discovery: asks product + intended use, import/manufacture/sell, class, sterile/measuring, existing licence, by when they want to start (BIS also: models, factory, applicant, shipment/tender deadline; EPR: producer/importer/brand owner, volume). e.g. "What is the product name and intended use?" / "By when do you want to start business/import/manufacturing?" Budget is NOT required for a hit: the training never teaches asking it.
Next step secured: call ends with a concrete action, owner and time. e.g. "Sir, if you share documents today, we can start the initial review and give you a clear roadmap." / "I'll share the quotation and checklist. Once payment is confirmed, our documentation team will start." / summary close: "as discussed, you will share the product details and existing documents, and we will review and update you." Specific time over "shortly": "I will confirm by 5 PM today."
Confidence inducement: calm authority without guarantee; acknowledges, shows process. e.g. "Filing is simple. Approval requires technical documentation and regulatory handling." / "No one can guarantee approval, but we ensure everything is filed correctly." Not a hit: "100% ho jayega", "guaranteed".
Client references: offers named clients or references. e.g. "Still unsure? We will give you client references, call them directly and ask." (cosmetics deck; also quotes 15+ yrs, 500+ clients, 2000+ projects).
Similar products/state/industry: agent says ELT has handled the same kind of product, state or industry. Not in training material as scripted lines (only "serving cosmetics, medical device, food and consumer brands across India, Gulf, Europe, US, East Asia").
Case studies: telling a concrete past client story. Not in training material (only trainer exercises, no pitch stories).
Price justification: ties fee to scope. e.g. "In regulatory work cost is not the biggest factor, approval is. If rejected: 2-3 months delay, re-filing, double cost. You are paying not for filing but for safe approval." / "It is not a 2-3 week process, it is 6 months: account opening, drafting, submission, query handling, gap analysis, CDSCO PRO hearing." Quote govt fee, professional fee, GST as separate lines.
Negotiation: no early discount; compares scope; offers choice. e.g. "Aap low cost choose kar sakte ho ya safe approval, decision aapka." / "High as compared to what exactly?" / "Let us compare line by line." "Sir last price hai" or an early discount without comparing scope is a MISS here (taught as the wrong response), not rudeness. Approved discount limits: not in training material.
Relevant upselling: adds a linked service only when triggered. e.g. importer needs MD42 first; manufacturer needs MD13 + QMS; "Ask: is your ISO 13485 with audit or without?"; cosmetics importer -> Legal Metrology + EPR; annual compliance/retention.
Subtle fear expansion: real risk, not scare. e.g. "Most clients apply without proper documentation and later face rejection or delay." / "Rejection ka risk tab hota hai jab documentation weak ho, label mismatch ho, FSC issue ho." Also consignment held, penalties (EPR up to ₹1L; FSSAI up to ₹5L). Not a hit: exaggerated or false risk.
Legal padded benefits: ties service to law and market access. e.g. IMDR 2017 / G.S.R. 777(E) VRN rule, "cosmetics cannot be cleared at any port without COS-2", "avoid penalties, eligible to trade on marketplaces" (EPR), "early approval means faster market entry, investor-ready".
Documentation assurance: promises checklist, gap analysis, drafts, review before filing, honesty on gaps. e.g. "Before starting, I'll review your documents and give you exact compliance gap." / "Before filing, we share everything for your approval." / "If a legal document is missing we tell you early."
Language matching: speaks the client's language (Hinglish or English), simple words, no jargon. e.g. Confused client: "Simple language me samjha deta hoon." Rule: "Jargon is not expertise." No stronger rule in training material.
RUDE / IMPATIENT (penalty): arguing, raising voice, interrupting, taking it personally, sarcasm, running down a competitor ("Unka kaam acha nahi hota"), ego clash ("Sir aap nahi kar paoge"), false commitment to end the call, desperation.
DEAD AIR: a deliberate pause after stating price or an answer is taught (silence technique), not a fault. Unhandled = agent has no answer and leaves silence without acknowledging. Taught fixes: "Let me verify this and update you", "I will check with our technical team", "Noted Sir". Time thresholds: not in training material.`;

export const ELT_OBJECTIONS = `OBJECTIONS AND TAUGHT RESPONSES (frame: acknowledge -> clarify -> respond with risk + value + authority -> redirect to close)
- "Price is high": acknowledge; reframe to approval; risk (rejection, 2-3 months, re-filing, double cost); value (documentation, compliance check, query handling); "you pay for safe approval". Ask whether they compare amount or scope, and whether govt fee is in the comparison. Never "discount de deta hoon".
- "Other consultant is cheaper": ask if their scope has drafting, gap analysis, query handling; "most consultants only file"; "we focus on approval"; compare line by line; never criticise them.
- "How can we trust you": process, checklist, pre-review, share everything before filing, no blind commitments; start with a small step (document review).
- "What is your USP": end-to-end, documentation support, practical CDSCO experience, query handling.
- "Are you capable": classification, documentation strength, query handling, structured process.
- "What if rejected": risk arises from weak documents, label mismatch, technical data; so gap analysis first, risks told upfront.
- "I will do it myself": respect; complexity is documentation, technical file, query handling; "most clients come to us after delay".
- "Guarantee approval / in 7 days / certificate tomorrow": no guarantee; approval depends on authority; we guarantee review, correct filing, query handling; timelines only after documents confirmed.
- "Tell me the fee now": qualify first; share fee structure and checklist today, exact figure after scope is fixed; fees depend on licence type, products, sites, complexity; govt fee separate.
- BIS: "We have CE/ISO" (India certifies against Indian Standards; let me confirm); "Competitor sells without BIS" (their status does not change yours; verify notification); "Testing done so certified" (report is evidence, grant still pending).
- MDR: "Competitor has MD05/MD15 for same device" (before Oct 2022; now VRN); "VRN is just a file number" (portal says file number is the registration number); "Why charge when no govt fee" (ELT supplies CDSCO-approved undertakings and handles issues); "Can test licence be rejected" (rare; queries resolved).
- Legal Metrology: notice outcome never promised before internal review; model approval price: technical approval not simple filing, exclusions stated.
- Urgent client: do not promise "1 month"; control what ELT controls (documentation and filing), timelines depend on authority.
- Techniques: mirror, silence, assumptive close, choice close ("document review or full process?").`;

export const ELT_CALL_STRUCTURE = `TAUGHT CALL STRUCTURE (Sales Flow Part 3; client-psychology Part 1-2)
1 Opening + agenda: "This is [Name] from ELT Corporate... I'll first understand your requirement, then guide you on licence, documents, timeline and cost." 2 Qualification questions (company, import/mfg/sell, product + intended use, class, sterile/measuring, existing licence, start date). 3 Identify right service (never guess class, never quote first). 4 Explain risk. 5 Position ELT (gap analysis, drafts, filing, queries, until approval). 6 Explain process. 7 Timeline (no overpromise). 8 Fees confidently: govt fee + professional fee + GST as separate lines, scope included. 9 Handle objections. 10 Close with next action (soft / strong / payment close).
Trigger order: Authority -> Fear -> Greed (benefit) -> Urgency -> Close. Identify client type (analytical, price-sensitive, fear-based, urgent, confused) and adapt.
Phone etiquette: confirm convenient time, introduce self, listen without interrupting, take notes, clarify, summarise, state who does what, confirm when you will revert.
Evidence for MANDATORY metrics (taught on every call): Need discovery (every deck), Knowledge impartation (seven things; "even if the client doesn't ask, share govt fee structure"), Next step secured (step 10; closing summary; "what is next step?"), Confidence without overpromise (golden rule in Parts 3-5).
Contextual only: references, case studies, similar clients, upselling, fear, legal benefits (taught as situational), price justification/negotiation (only when price comes up).
Rules of thumb: listen first; never assume the requirement; never guess a regulatory answer; never promise outcomes; acknowledge every message; specific timelines; follow up with context.`;

export const ELT_CONTEXT = [ELT_ABOUT, ELT_SERVICES, ELT_URGENCY, ELT_METRICS, ELT_OBJECTIONS, ELT_CALL_STRUCTURE].join('\n\n');
