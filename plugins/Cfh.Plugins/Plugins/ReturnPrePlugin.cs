using System;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Cfh.Plugins
{
    /// <summary>
    /// Pre-operation on Create and Update of cfr_return.
    /// Create: defaults status, version and due date (BR-08, BR-09).
    /// Update: locks submitted returns (BR-12) and validates submission (BR-13, BR-14), stamping the submitted date and late flag.
    /// </summary>
    public sealed class ReturnPrePlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            if (c.IsCreate) OnCreate(c);
            else if (c.IsUpdate) OnUpdate(c);
        }

        private static void OnCreate(LocalContext c)
        {
            var t = c.Target;
            if (t.Option("cfr_returnstatus") == null) t["cfr_returnstatus"] = new OptionSetValue(Opt.ReturnStatus.Draft);
            if (!t.Contains("cfr_version") || t["cfr_version"] == null) t["cfr_version"] = 1;
            if (t.GetAttributeValue<DateTime?>("cfr_duedate") == null)
            {
                var due = DueDate(c, t.GetAttributeValue<EntityReference>("cfr_reportingperiodid"), t.GetAttributeValue<EntityReference>("cfr_electionid"), 0m);
                if (due.HasValue) t["cfr_duedate"] = due.Value;
            }
        }

        private static void OnUpdate(LocalContext c)
        {
            var preStatus = c.Pre<OptionSetValue>("cfr_returnstatus");
            var before = preStatus == null ? (int?)null : preStatus.Value;

            if (!LockRules.IsEditable(before))
            {
                var blocked = LockRules.BlockedChanges(c.Target.Attributes.Keys, LockRules.ReturnFieldsAfterSubmit, "cfr_returnid");
                if (blocked.Count > 0)
                    throw new InvalidPluginExecutionException("This return has been submitted and is locked. Create an amended version to change it (BR-12). Fields: " + string.Join(", ", blocked));
                return;
            }

            var after = c.Target.Option("cfr_returnstatus");
            if (after != Opt.ReturnStatus.Submitted) return;

            var count = CountTransactions(c, c.PrimaryId);
            var errors = ReturnRules.ValidateSubmission(c.Get<bool>("cfr_declarationaccepted"), c.Get<bool>("cfr_nilreturn"), count);
            if (errors.Count > 0) throw new InvalidPluginExecutionException(string.Join(" ", errors));

            var today = DateTime.UtcNow.Date;
            var due = c.Get<DateTime?>("cfr_duedate");
            if (c.Get<OptionSetValue>("cfr_returntype") != null && c.Get<OptionSetValue>("cfr_returntype").Value == Opt.ReturnType.SpendingReturn)
            {
                var total = c.Get<Money>("cfr_totalspend");
                var recalculated = DueDate(c, null, c.Get<EntityReference>("cfr_electionid"), total == null ? 0m : total.Value);
                if (recalculated.HasValue) { due = recalculated; c.Target["cfr_duedate"] = due.Value; }
            }
            c.Target["cfr_submitteddate"] = today;
            c.Target["cfr_islate"] = ReturnRules.IsLate(today, due);
        }

        private static DateTime? DueDate(LocalContext c, EntityReference period, EntityReference election, decimal totalSpend)
        {
            if (period != null)
            {
                var p = c.System.Retrieve("cfr_reportingperiod", period.Id, new ColumnSet("cfr_enddate", "cfr_duedate"));
                var explicitDue = p.GetAttributeValue<DateTime?>("cfr_duedate");
                if (explicitDue.HasValue) return explicitDue;
                var end = p.GetAttributeValue<DateTime?>("cfr_enddate");
                if (end.HasValue) return ReturnRules.QuarterlyDueDate(end.Value, (int)c.Rules.Get(RuleKeys.QuarterlyDueDays, end.Value));
            }
            if (election != null)
            {
                var e = c.System.Retrieve("cfr_election", election.Id, new ColumnSet("cfr_pollingdate"));
                var polling = e.GetAttributeValue<DateTime?>("cfr_pollingdate");
                if (polling.HasValue)
                    return ReturnRules.SpendingDueDate(polling.Value, totalSpend,
                        c.Rules.Get(RuleKeys.SpendReturnHighThreshold, polling.Value),
                        (int)c.Rules.Get(RuleKeys.SpendReturnDaysLow, polling.Value),
                        (int)c.Rules.Get(RuleKeys.SpendReturnDaysHigh, polling.Value));
            }
            return null;
        }

        private static int CountTransactions(LocalContext c, Guid returnId)
        {
            var total = 0;
            foreach (var table in new[] { "cfr_donation", "cfr_loan", "cfr_spenditem" })
            {
                var q = new QueryExpression(table) { ColumnSet = new ColumnSet(false), TopCount = 1 };
                q.Criteria.AddCondition("cfr_returnid", ConditionOperator.Equal, returnId);
                q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
                total += c.System.RetrieveMultiple(q).Entities.Count;
            }
            return total;
        }
    }
}
