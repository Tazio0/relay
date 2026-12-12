# Running cost estimate

AWS Amplify Gen 3 Basic is advertised at USD 0/month. The published allowance includes hosting, managed PostgreSQL, authentication and the Data API. It includes 5 vCPU-hours for builds and compute, 400 GB-hours of memory, 100 BCU-hours per backend, 1 GB-month database storage per backend, 100 GB transfer and one million CDN requests.

Illustrative pilot: if the backend is awake for 60 hours monthly at its 0.5 BCU minimum, backend usage is 30 BCU-hours. This is a planning assumption, not measured consumption. Relay's projected Amplify charge is USD 0 on Basic, subject to staying inside the limits; exhaustion pauses the relevant resource. Hosting compute and storage must be measured after deployment. No paid AI service is required. Additional AWS services, if ever introduced, would have separate pricing. Avoid frequent polling or a permanent scheduler that keeps the backend awake.

Source: https://aws.amazon.com/amplify/pricing/ (checked 12 December 2026 UTC). Recheck the account plan, usage and pricing before submission.
