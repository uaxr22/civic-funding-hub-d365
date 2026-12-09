using System;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;

namespace Cfh.Plugins
{
    /// <summary>BR-01. Pre-operation on Create and Update of cfr_donation: validates and sets cfr_isrelevant.</summary>
    public sealed class DonationRelevancePlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            var value = c.Get<Money>("cfr_value");
            var received = c.Get<DateTime?>("cfr_receiveddate");
            if (value == null || !received.HasValue) return;

            if (value.Value <= 0) throw new InvalidPluginExecutionException("A donation must have a value above zero.");
            if (received.Value.Date > DateTime.UtcNow.Date) throw new InvalidPluginExecutionException("The received date cannot be in the future.");

            var minimum = c.Rules.Get(RuleKeys.MinDonationValue, received.Value);
            c.Target["cfr_isrelevant"] = DonationRules.IsRelevant(value.Value, minimum);
            if (c.IsCreate && !c.Target.Contains("cfr_permissibilityresult"))
                c.Target["cfr_permissibilityresult"] = new OptionSetValue(Opt.Permissibility.NotChecked);
        }
    }
}
