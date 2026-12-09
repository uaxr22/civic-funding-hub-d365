using Cfh.Rules;
using Microsoft.Xrm.Sdk;

namespace Cfh.Plugins
{
    /// <summary>
    /// BR-17. Update of cfr_permissibilitycheck (cfr_result).
    /// Pre-operation: an override needs a reason, and records who overrode it.
    /// Post-operation: copies the override onto the donation.
    /// </summary>
    public sealed class PermissibilityOverridePlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            if (c.Get<OptionSetValue>("cfr_result") == null || c.Get<OptionSetValue>("cfr_result").Value != Opt.Permissibility.Overridden) return;

            if (c.Stage == 20)
            {
                var reason = c.Get<string>("cfr_overridereason");
                if (string.IsNullOrWhiteSpace(reason))
                    throw new InvalidPluginExecutionException("Enter an override reason before overriding a permissibility result (BR-17).");
                c.Target["cfr_overriddenbyid"] = new EntityReference("systemuser", c.Context.InitiatingUserId);
                return;
            }

            var donation = c.Get<EntityReference>("cfr_donationid");
            if (donation == null) return;
            var upd = new Entity("cfr_donation", donation.Id);
            upd["cfr_permissibilityresult"] = new OptionSetValue(Opt.Permissibility.Overridden);
            c.System.Update(upd);
        }
    }
}
