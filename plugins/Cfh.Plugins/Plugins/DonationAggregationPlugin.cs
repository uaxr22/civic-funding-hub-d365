using System;
using System.Collections.Generic;
using System.Linq;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Cfh.Plugins
{
    /// <summary>
    /// BR-02 to BR-04. Post-operation on Create, Update and Delete of cfr_donation.
    /// Re-adds the donor's donations to the same entity in the calendar year and sets
    /// cfr_isreportable and cfr_donoryeartotal on each of them.
    /// </summary>
    public sealed class DonationAggregationPlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            var combos = new HashSet<string>();
            var work = new List<Tuple<Guid, Guid, int>>();
            Action<EntityReference, EntityReference, DateTime?> add = (donor, ret, date) =>
            {
                if (donor == null || ret == null || !date.HasValue) return;
                var key = donor.Id + "|" + ret.Id + "|" + date.Value.Year;
                if (combos.Add(key)) work.Add(Tuple.Create(donor.Id, ret.Id, date.Value.Year));
            };

            add(c.Pre<EntityReference>("cfr_donorid"), c.Pre<EntityReference>("cfr_returnid"), c.Pre<DateTime?>("cfr_receiveddate"));
            if (!c.IsDelete) add(c.Get<EntityReference>("cfr_donorid"), c.Get<EntityReference>("cfr_returnid"), c.Get<DateTime?>("cfr_receiveddate"));

            foreach (var w in work) Recalculate(c, w.Item1, w.Item2, w.Item3);
        }

        private static void Recalculate(LocalContext c, Guid donorId, Guid returnId, int year)
        {
            var ret = c.System.Retrieve("cfr_return", returnId, new ColumnSet("cfr_entityid"));
            var entityRef = ret.GetAttributeValue<EntityReference>("cfr_entityid");
            if (entityRef == null) return;
            var account = c.System.Retrieve("account", entityRef.Id, new ColumnSet("cfr_entitytype"));

            var q = new QueryExpression("cfr_donation") { ColumnSet = new ColumnSet("cfr_value", "cfr_receiveddate", "cfr_isreportable", "cfr_donoryeartotal", "cfr_isrelevant") };
            q.Criteria.AddCondition("cfr_donorid", ConditionOperator.Equal, donorId);
            q.Criteria.AddCondition("cfr_receiveddate", ConditionOperator.OnOrAfter, new DateTime(year, 1, 1));
            q.Criteria.AddCondition("cfr_receiveddate", ConditionOperator.OnOrBefore, new DateTime(year, 12, 31));
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            var link = q.AddLink("cfr_return", "cfr_returnid", "cfr_returnid", JoinOperator.Inner);
            link.LinkCriteria.AddCondition("cfr_entityid", ConditionOperator.Equal, entityRef.Id);
            link.LinkCriteria.AddCondition("cfr_returnstatus", ConditionOperator.NotEqual, Opt.ReturnStatus.Superseded);
            var rows = c.System.RetrieveMultiple(q).Entities;

            var asOf = new DateTime(year, 12, 31) < DateTime.UtcNow.Date ? new DateTime(year, 12, 31) : DateTime.UtcNow.Date;
            var minimum = c.Rules.Get(RuleKeys.MinDonationValue, asOf);
            var threshold = DonationRules.ThresholdFor(account.Option("cfr_entitytype"),
                c.Rules.Get(RuleKeys.CentralReportingThreshold, asOf), c.Rules.Get(RuleKeys.AccountingUnitReportingThreshold, asOf));

            var lines = rows.Select(r => new DonationLine { Id = r.Id, ReceivedDate = r.GetAttributeValue<DateTime>("cfr_receiveddate"), Value = r.MoneyValue("cfr_value") });
            var results = DonationRules.Aggregate(lines, minimum, threshold);
            c.Trace.Trace("Aggregated {0} donations for donor {1} in {2}; threshold {3}", rows.Count, donorId, year, threshold);

            foreach (var res in results)
            {
                var row = rows.First(r => r.Id == res.Id);
                if (row.GetAttributeValue<bool>("cfr_isreportable") == res.IsReportable
                    && row.MoneyValue("cfr_donoryeartotal") == res.YearTotal
                    && row.GetAttributeValue<bool>("cfr_isrelevant") == res.IsRelevant
                    && row.Contains("cfr_donoryeartotal")) continue;
                var upd = new Entity("cfr_donation", res.Id);
                upd["cfr_isreportable"] = res.IsReportable;
                upd["cfr_isrelevant"] = res.IsRelevant;
                upd["cfr_donoryeartotal"] = new Money(res.YearTotal);
                c.System.Update(upd);
            }
        }
    }
}
