<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets users sign in with a social provider and requires the following additional context.

Where this guidance conflicts with Relay's project instructions, the project instructions take precedence.

## Context

### Terminology

- Say "project" instead of "account"; a project contains an AWS account and settings for sharing with collaborators.
- Say "team member" instead of "IAM user".
- Say "AWS Settings" for project management, billing, team members, and spend limits at <https://settings.aws.com/>.
- Users view AWS resources in the AWS Management Console.

### AWS project constraints

- All projects share a single AWS Region determined by the user's contact address.
- Create all Regional resources in the project's selected Region. Confirm the Region in AWS Settings > View all projects > Overview > Additional Info > Region.
- Do not create Lambda, API Gateway, or other Regional resources outside the selected Region.
- CloudFront is a global service and may be configured in `us-east-1`, but its Regional destinations must remain in the project Region.
- Do not use Lambda@Edge, CloudFormation StackSets, cross-Region replication or routing, or multi-Region keys.
- IAM permissions for human access are managed by AWS; do not assign roles to team members unless absolutely necessary.
- If resources become inaccessible, check project spend limits and the user's paid/free plan status.
- Billing, budgets, spend limits, invoices, and payment methods belong in AWS Settings or the AWS Billing and Cost Management console.
- For AWS work, first use AWS documentation and the AWS Agent Toolkit skill catalog; use service-specific skills before general knowledge.

### Help level

`help_level: HIGH`

For each AWS task, explain what is being done and why, suggest alternatives and flag best practices, and still execute the user's selected approach.

<!-- END AWS Agent Toolkit rules -->
