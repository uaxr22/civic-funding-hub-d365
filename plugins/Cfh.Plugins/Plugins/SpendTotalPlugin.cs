using System;
using System.Collections.Generic;
using System.Linq;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Cfh.Plugins
{
    /// <summary>
    /// BR-10. Post-operation on Create, Update and Delete of cfr_spenditem. Totals spending on the return,
    /// flags a warning at the warning percentage, and opens a case when the election limit is exceeded.
    /// </summary>
    public sealed class SpendTotalPlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            var ids = new List<Guid>();
            var pre = c.Pre<EntityReference>("cfr_returnid");
            if (pre != null) ids.Add(pre.Id);
            if (!c.IsDelete)
            {
                var now = c.Get<EntityReference>("cfr_returnid");
                if (now != null && !ids.Contains(now.Id)) ids.Add(now.Id);
            }
            foreach (var id in ids) Recalculate(c, id);
        }

        private static void Recalculate(LocalContext c, Guid returnId)
        {
            var q = new QueryExpression("cfr_spenditem") { ColumnSet = new ColumnSet("cfr_amount") };
            q.Criteria.AddCondition("cfr_returnid", ConditionOperator.Equal, returnId);
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            var total = c.System.RetrieveMultiple(q).Entities.Sum(e => e.MoneyValue("cfr_amount"));

            var ret = c.System.Retrieve("cfr_return", returnId, new ColumnSet("cfr_electionid", "cfr_entityid", "cfr_name"));
            decimal? limit = null;
            var electionRef = ret.GetAttributeValue<EntityReference>("cfr_electionid");
            if (electionRef != null)
            {
                var election = c.System.Retrieve("cfr_election", electionRef.Id, new ColumnSet("cfr_spendinglimit"));
                var m = election.GetAttributeValue<Money>("cfr_spendinglimit");
                if (m != null) limit = m.Value;
            }
            var status = SpendRules.Evaluate(total, limit, c.Rules.Get(RuleKeys.SpendWarningPercent));

            var upd = new Entity("cfr_return", returnId);
            upd["cfr_totalspend"] = new Money(total);
            upd["cfr_limitwarning"] = status != SpendStatus.Ok;
            c.System.Update(upd);

            if (status == SpendStatus.Breach && !Cases.HasOpenCase(c.System, Opt.CaseCategory.SpendingOverLimit, "cfr_returnid", returnId))
            {
                Cases.Open(c.System, "Spending over limit: " + ret.GetAttributeValue<string>("cfr_name"), Opt.CaseCategory.SpendingOverLimit,
                    ret.GetAttributeValue<EntityReference>("cfr_entityid"), new EntityReference("cfr_return", returnId), null,
                    string.Format("Total spending {0} is above the limit of {1} (BR-10).", Ext.Money(total), Ext.Money(limit.Value)));
            }
        }
    }
}
