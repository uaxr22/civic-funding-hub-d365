using Cfh.Rules;
using Microsoft.Xrm.Sdk;

namespace Cfh.Plugins
{
    /// <summary>
    /// Post-operation on Update of cfr_return (cfr_returnstatus). When a return is submitted, opens a
    /// Return Review case and marks the previous version, if any, as Superseded.
    /// </summary>
    public sealed class ReturnPostPlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            var before = c.Pre<OptionSetValue>("cfr_returnstatus");
            var after = c.Target.Option("cfr_returnstatus");
            var wasDraft = before == null || before.Value == Opt.ReturnStatus.Draft;
            if (!wasDraft || after != Opt.ReturnStatus.Submitted) return;

            var name = c.Get<string>("cfr_name");
            var returnRef = new EntityReference("cfr_return", c.PrimaryId);
            if (!Cases.HasOpenCase(c.System, Opt.CaseCategory.ReturnReview, "cfr_returnid", c.PrimaryId))
            {
                Cases.Open(c.System, "Review return " + name, Opt.CaseCategory.ReturnReview, c.Get<EntityReference>("cfr_entityid"), returnRef, null,
                    "Submitted return " + name + " is ready for review.");
            }

            var previous = c.Get<EntityReference>("cfr_previousversionid");
            if (previous != null)
            {
                var upd = new Entity("cfr_return", previous.Id);
                upd["cfr_returnstatus"] = new OptionSetValue(Opt.ReturnStatus.Superseded);
                c.System.Update(upd);
            }
        }
    }
}
