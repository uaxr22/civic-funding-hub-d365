namespace Cfh.Rules
{
    /// <summary>Choice values. Publisher option prefix 10450, so values are 104500000 + index in cfh-schema.json.</summary>
    public static class Opt
    {
        private const int P = 104500000;

        public static class EntityType
        {
            public const int RegisteredParty = P, AccountingUnit = P + 1, NonPartyCampaigner = P + 2, Candidate = P + 3, ReferendumCampaigner = P + 4;
        }

        public static class ReturnType
        {
            public const int DonationReport = P, LoanReport = P + 1, SpendingReturn = P + 2, AnnualAccounts = P + 3;
        }

        public static class ReturnStatus
        {
            public const int Draft = P, Submitted = P + 1, UnderReview = P + 2, QueryRaised = P + 3, Accepted = P + 4,
                AcceptedWithAmendments = P + 5, Rejected = P + 6, Superseded = P + 7;
        }

        public static class DonorType
        {
            public const int Individual = P, Company = P + 1, RegisteredParty = P + 2, TradeUnion = P + 3, BuildingSociety = P + 4,
                LimitedLiabilityPartnership = P + 5, FriendlySociety = P + 6, UnincorporatedAssociation = P + 7, Other = P + 8;
        }

        public static class Permissibility
        {
            public const int NotChecked = P, Permissible = P + 1, Impermissible = P + 2, NeedsManualReview = P + 3, Overridden = P + 4;
        }

        public static class CaseCategory
        {
            public const int RegistrationApplication = P, ReturnReview = P + 1, LateSubmission = P + 2, ImpermissibleDonation = P + 3,
                SpendingOverLimit = P + 4, Investigation = P + 5, DataCorrection = P + 6;
        }

        public static class SanctionStatus
        {
            public const int Proposed = P, Approved = P + 1, Issued = P + 2, Paid = P + 3, Appealed = P + 4, Withdrawn = P + 5;
        }

        public static class RegisterType
        {
            public const int Electoral = P, Company = P + 1;
        }

        public static class RegisterStatus
        {
            public const int Active = P, Dissolved = P + 1, Removed = P + 2;
        }

        public static class CheckSource
        {
            public const int Electoral = P, Company = P + 1, Manual = P + 2;
        }
    }
}
