using System.Collections.Generic;
using System.Linq;

namespace Cfh.Rules
{
    public sealed class PermissibilityOutcome
    {
        public int Result { get; set; }
        public int Source { get; set; }
        public string Detail { get; set; }
    }

    public static class PermissibilityRules
    {
        /// <summary>
        /// BR-05 / BR-06. registerStatuses holds the status of each register entry that matched the donor
        /// (electoral register by name and postcode, company register by company number).
        /// </summary>
        public static PermissibilityOutcome Evaluate(int? donorType, IList<int> registerStatuses)
        {
            registerStatuses = registerStatuses ?? new List<int>();
            if (donorType == Opt.DonorType.Individual)
            {
                if (registerStatuses.Any(s => s == Opt.RegisterStatus.Active))
                    return Outcome(Opt.Permissibility.Permissible, Opt.CheckSource.Electoral, "Donor found on the electoral register.");
                if (registerStatuses.Count > 0)
                    return Outcome(Opt.Permissibility.Impermissible, Opt.CheckSource.Electoral, "Donor's electoral register entry is no longer active.");
                return Outcome(Opt.Permissibility.Impermissible, Opt.CheckSource.Electoral, "Donor not found on the electoral register.");
            }
            if (donorType == Opt.DonorType.Company)
            {
                if (registerStatuses.Any(s => s == Opt.RegisterStatus.Active))
                    return Outcome(Opt.Permissibility.Permissible, Opt.CheckSource.Company, "Company is registered and active.");
                if (registerStatuses.Count > 0)
                    return Outcome(Opt.Permissibility.Impermissible, Opt.CheckSource.Company, "Company is dissolved or removed from the register.");
                return Outcome(Opt.Permissibility.Impermissible, Opt.CheckSource.Company, "Company number not found on the company register.");
            }
            return Outcome(Opt.Permissibility.NeedsManualReview, Opt.CheckSource.Manual, "This donor type needs a manual check by a case officer.");
        }

        private static PermissibilityOutcome Outcome(int result, int source, string detail)
        {
            return new PermissibilityOutcome { Result = result, Source = source, Detail = detail };
        }
    }
}
