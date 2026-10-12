<!--
FILE: docs/OBSERVABILITY.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Observability, Product Metrics and Data-Cost Governance

> **Edition:** 0.2 | **Status:** PROPOSED instrumentation framework. The October commercial blueprint reports only partial GA4 consent instrumentation and insufficient product/funnel metrics. These events and SLOs are **not claimed to exist**. See [SECURITY](SECURITY.md) and [COMMERCIAL_MODEL](COMMERCIAL_MODEL.md).

## Three linked questions

1. **Is the platform healthy?** Error rate, slow search, unavailable City source, expired signed blob links, and job queue failure.
2. **Is the information defensible?** Ratio of numeric claims with source/effective date, CRS validation failure count, report verification success.
3. **Does the product create and retain value?** Qualified parcel sessions, report previews, purchases, return analyses, paid team active use, and cost per workflow.

## Event taxonomy (PROPOSED)

| Event | Semantics | Suggested non-identifying properties |
|---|---|---|
| `parcel_search_submitted` | A user submits a qualified search | search kind; app area; result state; no raw address |
| `parcel_resolved` | User reaches a validated real parcel | source class; elapsed duration; ambiguous flag |
| `property_evidence_viewed` | A claim/source is inspected | claim class; evidence tier; stale boolean |
| `planning_analysis_completed` | Valid advisory calculation made | operation class; inputs present; rule version token |
| `dossier_preview_opened` | A preview is shown | report type; missing-section count; source count |
| `checkout_started` | Server quote accepted for checkout | offer ID; anonymized segment; currency |
| `payment_outcome_recorded` | Verified backend payment status | outcome category; order ID in restricted service log only |
| `dossier_generation_completed` | Artifact produced or failed | duration; outcome; verification status; cost bucket |
| `watchlist_changed` | Real source change detected | evidence family; age; notification opted in |
| `tenant_budget_denied` | Request hit limit/budget | cost category; policy code; route class |

Property IDs, owner names, coordinates, raw prompts, emails, addresses, payment references and API keys can be identifying or sensitive. Do **not** put them into ordinary third-party analytics properties. Define separate privacy-gated operational logs for justified forensic use.

## Recommended correlation fields

`request_id`, `trace_id`, `operation_id`, `service_name`, `build_revision`, `route_template`, `operation_kind`, `duration_ms`, `outcome_code`, `evidence_tier`, `source_age_class`, `quota_policy_id`, and a **privacy-safe** tenant attribution available only to permitted operators.

## Product funnel math (metric definitions)

| KPI | Denominator → numerator or observation |
|---|---|
| Activation | Qualified sessions → sessions resolving parcel plus one cited valuation/zoning/constraint answer |
| Time to value | Median time from entry/start search to first source-backed decision answer |
| Public conversion | Public parcel teaser sessions → new consenting accounts |
| Report conversion | Eligible report previews → verified successful first purchases |
| Subscription conversion | Trial/free eligible tenants → paid tenants, by use case |
| Paid retention | Paying tenant cohorts using property analysis in successive measurement periods |
| Source reliability | Source requests → timely validated source responses; categorized by provider |
| Trust coverage | Published numeric claims with complete source/tier/date metadata ÷ all published numeric claims |
| Unit economics | External data + map + AI + compute spend per completed paid workflow and per tenant |

Do not declare targets until a baseline and business owner exist. Ensure checkout financial truth is reconciled to provider/ledger records rather than derived from analytics click events.

## Alerting principles

- Page on verified tenant breach or privileged auth regression, not every routine 4xx.
- Alert on dramatic source failure, unknown CRS/geometry spikes and missing provenance in paid outputs.
- Alert on payment ledger/provider mismatch, duplicated webhooks and report credit double spends.
- Track long-running queue/report jobs, storage expiry errors and unexpected cost expansion.
- Define severity, owner, contact method, suppression and privacy-safe runbook query for each alert.

## Suggested dashboard groups

1. **GIS / source health:** provider validity, age, CRS fixtures and fetch failures.
2. **API and tenancy:** error categories, denied requests, anomalous authorization behavior.
3. **Dossier quality:** generated/failed, hash verification, source completeness, licensed sections excluded.
4. **Commercial funnel:** preview → purchase → report → repeat use, segmented by approved persona/plan.
5. **External cost:** by capability and tenant quota tier, aggregated without leaking private records.

## Data protection and retention review

Before sending events to any third-party analytics system, document lawful basis, consent conditions, purpose, retention, regional transfer/vendor agreement, opt-out method and access restrictions. Personal/regulated records should be kept out of dashboards by design. POPIA counsel review is a launch gate for commercial behavioral profiling.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
