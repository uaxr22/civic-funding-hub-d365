using System;
using System.Linq;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Cfh.Plugins
{
    /// <summary>
    /// BR-05 to BR-07. Asynchronous post-operation on Create of cfr_donation, and Update of cfr_donorid.
    /// Checks the donor against the (mock) register in cfr_registerentry, records a cfr_permissibilitycheck,
    /// and opens a case when the donor is impermissible or needs a manual check.
    /// </summary>
    public sealed class PermissibilityCheckPlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            var donationId = c.PrimaryId;
            var donation = c.System.Retrieve("cfr_donation", donationId, new ColumnSet("cfr_donorid", "cfr_returnid", "cfr_receiveddate", "cfr_value", "cfr_name"));
            var donorRef = donation.GetAttributeValue<EntityReference>("cfr_donorid");
            if (donorRef == null) return;
            var donor = c.System.Retrieve("cfr_donor", donorRef.Id, new ColumnSet("cfr_name", "cfr_donortype", "cfr_postcode", "cfr_companynumber"));
            var donorType = donor.Option("cfr_donortype");

            var q = new QueryExpression("cfr_registerentry") { ColumnSet = new ColumnSet("cfr_registerstatus") };
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            if (donorType == Opt.DonorType.Individual)
            {
                q.Criteria.AddCondition("cfr_registertype", ConditionOperator.Equal, Opt.RegisterType.Electoral);
                q.Criteria.AddCondition("cfr_name", ConditionOperator.Equal, donor.GetAttributeValue<string>("cfr_name") ?? string.Empty);
                q.Criteria.AddCondition("cfr_postcode", ConditionOperator.Equal, donor.GetAttributeValue<string>("cfr_postcode") ?? string.Empty);
            }
            else
            {
                q.Criteria.AddCondition("cfr_registertype", ConditionOperator.Equal, Opt.RegisterType.Company);
                q.Criteria.AddCondition("cfr_companynumber", ConditionOperator.Equal, donor.GetAttributeValue<string>("cfr_companynumber") ?? string.Empty);
            }
            var statuses = donorType == Opt.DonorType.Individual || donorType == Opt.DonorType.Company
                ? c.System.RetrieveMultiple(q).Entities.Select(e => e.Option("cfr_registerstatus") ?? Opt.RegisterStatus.Active).ToList()
                : new System.Collections.Generic.List<int>();

            var outcome = PermissibilityRules.Evaluate(donorType, statuses);

            var check = new Entity("cfr_permissibilitycheck");
            check["cfr_donationid"] = new EntityReference("cfr_donation", donationId);
            check["cfr_checksource"] = new OptionSetValue(outcome.Source);
            check["cfr_result"] = new OptionSetValue(outcome.Result);
            check["cfr_checkeddate"] = DateTime.UtcNow.Date;
            check["cfr_details"] = outcome.Detail;
            c.System.Create(check);

            var upd = new Entity("cfr_donation", donationId);
            upd["cfr_permissibilityresult"] = new OptionSetValue(outcome.Result);
            c.System.Update(upd);

            var donorUpd = new Entity("cfr_donor", donor.Id);
            donorUpd["cfr_permissibilitystatus"] = new OptionSetValue(outcome.Result);
            c.System.Update(donorUpd);

            if (outcome.Result != Opt.Permissibility.Impermissible && outcome.Result != Opt.Permissibility.NeedsManualReview) return;
            if (Cases.HasOpenCase(c.System, Opt.CaseCategory.ImpermissibleDonation, "cfr_donationid", donationId)) return;

            var returnRef = donation.GetAttributeValue<EntityReference>("cfr_returnid");
            var ret = c.System.Retrieve("cfr_return", returnRef.Id, new ColumnSet("cfr_entityid"));
            var received = donation.GetAttributeValue<DateTime?>("cfr_receiveddate") ?? DateTime.UtcNow.Date;
            var days = (int)c.Rules.Get(RuleKeys.ImpermissibleReturnDays, received);
            var title = (outcome.Result == Opt.Permissibility.Impermissible ? "Impermissible donation: " : "Check donor: ") + donor.GetAttributeValue<string>("cfr_name");
            var description = string.Format("{0} Donation {1} of {2} received {3:dd MMM yyyy}. If impermissible it must be returned by {4:dd MMM yyyy} (BR-07).",
                outcome.Detail, donation.GetAttributeValue<string>("cfr_name"), Ext.Money(donation.MoneyValue("cfr_value")), received, received.AddDays(days));
            Cases.Open(c.System, title, Opt.CaseCategory.ImpermissibleDonation, ret.GetAttributeValue<EntityReference>("cfr_entityid"), returnRef, new EntityReference("cfr_donation", donationId), description);
        }
    }
}
