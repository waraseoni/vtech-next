# Payment Allocation Backfill Report — 30 Nov 2026

**Scope:** Step C / `payment_allocations`  
**Database:** test DB abhi `.env.local` (`gzopjezdrnarplfcijyv`) par point karta hai. Is report ke liye sirf read-only queries chalayi gayin. **Live DB `.env.local.vtech` (`rklyznlrcrysdpksltxm`) ko kabhi touch nahi kiya gaya.**

## Summary

| Bucket | Count | Action |
| --- | ---: | --- |
| Total `client_payments` | 1 | — |
| Already allocation-backed payments | 0 | backfill re-run safe |
| `job_id` only | 1 | job allocation expected |
| `bill_no` only, `job_id` null | 0 | sale allocation expected |
| `job_id` + `bill_no` (ambiguous) | 0 | `needs_review` list empty |
| `loan_id` only | 0 | Phase 1 me skip (collect-emi alag flow) |
| Koi reference nahi (On account) | 0 | allocation nahi |
| Unresolved `job_id` | 0 | — |
| Unresolved `bill_no` | 0 | — |

Schema verify (test DB, read-only OpenAPI): `payment_allocations` table maujood hai, 10 columns hain, aur dono RPCs expose hain:

- `/rpc/record_payment_with_allocations`
- `/rpc/update_payment_allocations`

## Verification query

Plan §2 ki query ka result:

| missing_job_backfill | missing_sale_backfill |
| ---: | ---: |
| 1 | 0 |

Ek legacy payment `id=1` hai: `client_id=1`, `job_id='3'`, `amount=1000`, `discount=0`, `loan_id=null`. Matching job `transaction_list.id=3`, `job_id='3'`, `client_name='1'`, `del_status=0` maujood hai — yaani mapping unambiguous hai.

> **Observation:** table/RPC ban gaye hain, par backfill rows abhi 0 hain. Migration ka backfill block insert-only + `on conflict do nothing` hai, isliye us block (ya poori migration) ko test DB par dobara chalana safe hai; koi payment update/delete nahi hoga. Live DB par kabhi nahi chalana.

## Needs review

Koi ambiguous ya unresolved row nahi mila. Loan rows bhi nahi mile, isliye Phase 1 loan-exclusion rule se koi data chhupa nahi.

## Safety statement

- Backfill **sirf insert** karta hai: `insert into payment_allocations ... on conflict (payment_id, source_type, source_id) do nothing`.
- `client_payments` par koi UPDATE/DELETE nahi.
- `loan_id` wale rows schedule se bahar rehte hain.
- Amount cap business credit `amount + discount` se hota hai; DB ka generated `net_amount` column kabhi insert nahi hota.
- Purana backup naye schema par restore karte waqt `payment_allocations` preserve hoti hai (backup file me table na ho to clear/insert dono skip).
