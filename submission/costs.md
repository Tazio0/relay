# Monthly running costs

On 29 December 2026, the Relay project was on the active AWS free plan. Amplify reported 6.09 BCU-hours for this backend across its branches in December to date. This is a usage reading. The monthly figure below is an estimate, and actual billed charges have yet to be verified.

Projected Amplify Basic cost for this pilot is **USD 0 per month**, provided usage stays inside the free allowances. On 2 January 2027 the AWS project still had an active free plan. Before the preview deployment, Amplify reported 0.0 BCU-hours for January to date. This reading excludes subsequent activity. Hosting consumption and billed charges still need checking.

| Item | Illustrative monthly workload | Basic allowance |
| --- | --- | --- |
| Users and sync | 5 teammates × 20 workdays × 2 syncs = 200 manual or entry syncs, plus 400 webhook deliveries | No paid scheduler assumed |
| Hosting compute | 10 builds × 3 minutes × 2 vCPUs plus 600 calls × 5 seconds × 1 vCPU ≈ 1.83 vCPU-hours | 5 vCPU-hours |
| Hosting memory | 10 builds × 3 minutes × 4 GB plus 600 calls × 5 seconds × 1 GB ≈ 2.83 GB-hours | 400 GB-hours |
| Database compute | 60 hours awake, including idle time, × 0.5–1 BCU = 30–60 BCU-hours | 100 BCU-hours per backend |
| Data stored | 400 events × 5 KB ≈ 2 MB of new event rows. Budget 100 MB total including history, graph and indexes | 1 GB-month per backend |
| Delivery | 1,000 visits × 2 MB ≈ 2 GB. 40 requests per visit gives 40,000 requests | 100 GB and 1 million CDN requests |
| Workspace reads | 5 users × 20 days × 1 hour × 240 visible-tab polls per hour = 24,000 refresh cycles. A cycle can issue several API reads | Track backend usage separately from CDN requests |

The account shares hosting allowances across apps. Builds, sign-in traffic, preview environments, a busier database, bots and polling could raise usage. The backend stays awake for five minutes after activity. A continuously awake backend at the minimum would use 730 × 0.5 = 365 BCU-hours, exceeding the Basic allowance. At 1 BCU, a backend could exhaust its allowance in 100 awake hours. At 0.5 BCU, that becomes 200 hours. Close unused visible tabs and check the usage dashboard during judging. Basic pauses exhausted resources. Review any paid plan change separately.

The design uses existing GitHub access and reads existing workflow results. It doesn't launch Actions jobs in connected repositories. Optional AI connections use the developer’s own provider plan or API key. No paid inference, custom domain, separate database or external monitoring subscription is assumed. Development CI and any third-party account charges are separate and unmeasured.

[Official Amplify pricing and limits](https://aws.amazon.com/amplify/pricing/) checked 16 December 2026. Before publication, record the plan, dates, actual build minutes, backend awake time, storage, delivery and charges from the account. Separate measured usage from a full-month projection. Do not include account identifiers.
