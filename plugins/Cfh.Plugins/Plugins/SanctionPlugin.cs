using System;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Cfh.Plugins
{
    /// <summary>
    /// BR-16. Pre-operation on Create and Update of cfr_sanction. Sanctions above the threshold can only be
    /// approved by a CFR Team Manager (or System Administrator), and cannot be issued before approval.
    /// </summary>
    public sealed class SanctionPlugin : PluginBase
    {
        private static readonly string[] ApproverRoles = { "CFR Team Manager", "System Administrator" };

        protected override void Run(LocalContext c)
        {
            if (c.IsCreate && c.Target.Option("cfr_status") == null)
                c.Target["cfr_status"] = new OptionSetValue(Opt.SanctionStatus.Proposed);

            var status = c.Get<OptionSetValue>("cfr_status");
            if (status == null) return;
            var amount = c.Get<Money>("cfr_amount");
            var needsApproval = SanctionRules.RequiresApproval(amount == null ? 0m : amount.Value, c.Rules.Get(RuleKeys.SanctionApprovalThreshold));

            if (status.Value == Opt.SanctionStatus.Approved && c.Changes("cfr_status"))
            {
                if (needsApproval && !UserHasRole(c, c.Context.InitiatingUserId))
                    throw new InvalidPluginExecutionException("Only a CFR Team Manager can approve a sanction of this amount (BR-16).");
                c.Target["cfr_approvedbyid"] = new EntityReference("systemuser", c.Context.InitiatingUserId);
            }

            if (status.Value == Opt.SanctionStatus.Issued && c.Changes("cfr_status"))
            {
                if (needsApproval && c.Get<EntityReference>("cfr_approvedbyid") == null)
                    throw new InvalidPluginExecutionException("This sanction must be approved by a CFR Team Manager before it is issued (BR-16).");
                var issued = c.Get<DateTime?>("cfr_issueddate") ?? DateTime.UtcNow.Date;
                c.Target["cfr_issueddate"] = issued;
                c.Target["cfr_paymentduedate"] = SanctionRules.PaymentDueDate(issued, (int)c.Rules.Get(RuleKeys.SanctionPaymentDays, issued));
            }
        }

        private static bool UserHasRole(LocalContext c, Guid userId)
        {
            var q = new QueryExpression("role") { ColumnSet = new ColumnSet("name"), TopCount = 1 };
            q.Criteria.AddCondition("name", ConditionOperator.In, ApproverRoles);
            var link = q.AddLink("systemuserroles", "roleid", "roleid");
            link.LinkCriteria.AddCondition("systemuserid", ConditionOperator.Equal, userId);
            return c.System.RetrieveMultiple(q).Entities.Count > 0;
        }
    }
}
