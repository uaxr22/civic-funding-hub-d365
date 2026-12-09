using System;
using System.Collections.Generic;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Cfh.Plugins
{
    /// <summary>
    /// BR-12. Pre-operation on Create, Update and Delete of cfr_donation, cfr_loan and cfr_spenditem.
    /// Blocks changes to transactions whose return is no longer in Draft.
    /// </summary>
    public sealed class TransactionLockPlugin : PluginBase
    {
        protected override void Run(LocalContext c)
        {
            var returns = new List<Guid>();
            var before = c.Pre<EntityReference>("cfr_returnid");
            if (before != null) returns.Add(before.Id);
            if (c.Target != null && c.Target.Contains("cfr_returnid"))
            {
                var after = c.Target.GetAttributeValue<EntityReference>("cfr_returnid");
                if (after != null && !returns.Contains(after.Id)) returns.Add(after.Id);
            }

            foreach (var returnId in returns)
            {
                var ret = c.System.Retrieve("cfr_return", returnId, new ColumnSet("cfr_returnstatus", "cfr_name"));
                if (LockRules.IsEditable(ret.Option("cfr_returnstatus"))) continue;

                var message = string.Format("Return {0} has been submitted and is locked. Create an amended version to change it (BR-12).", ret.GetAttributeValue<string>("cfr_name"));
                if (c.IsCreate || c.IsDelete) throw new InvalidPluginExecutionException(message);

                var blocked = LockRules.BlockedChanges(c.Target.Attributes.Keys, LockRules.TransactionFieldsAfterSubmit, c.Context.PrimaryEntityName + "id");
                if (blocked.Count > 0) throw new InvalidPluginExecutionException(message + " Fields: " + string.Join(", ", blocked));
            }
        }
    }
}
