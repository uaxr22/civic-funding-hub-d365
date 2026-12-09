using System;
using System.Collections.Generic;
using System.Linq;

namespace Cfh.Rules
{
    /// <summary>BR-12: once submitted, a return and its transactions are read-only except for system-managed fields.</summary>
    public static class LockRules
    {
        private static readonly HashSet<string> AlwaysAllowed = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "modifiedon", "modifiedby", "modifiedonbehalfby", "versionnumber", "exchangerate", "transactioncurrencyid",
            "timezoneruleversionnumber", "utcconversiontimezonecode", "importsequencenumber", "overriddencreatedon",
            "ownerid", "owningbusinessunit", "owninguser", "owningteam", "statecode", "statuscode",
        };

        public static readonly HashSet<string> ReturnFieldsAfterSubmit = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "cfr_returnstatus", "cfr_islate", "cfr_reminderstage", "cfr_lastreminderdate", "cfr_totalspend", "cfr_limitwarning", "cfr_submitteddate",
        };

        public static readonly HashSet<string> TransactionFieldsAfterSubmit = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "cfr_isrelevant", "cfr_isreportable", "cfr_donoryeartotal", "cfr_permissibilityresult", "cfr_returnedtodonordate", "cfr_published",
        };

        public static bool IsEditable(int? returnStatus)
        {
            return !returnStatus.HasValue || returnStatus.Value == Opt.ReturnStatus.Draft;
        }

        public static IList<string> BlockedChanges(IEnumerable<string> changedAttributes, ISet<string> allowed, string primaryKey)
        {
            return changedAttributes
                .Where(a => !string.Equals(a, primaryKey, StringComparison.OrdinalIgnoreCase))
                .Where(a => !AlwaysAllowed.Contains(a) && !allowed.Contains(a))
                .ToList();
        }
    }
}
