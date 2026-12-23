/**
 * Seller details and policy state that are NOT in public.settings yet. The owner fills
 * these in before publishing; anything left empty shows "To be provided" on the site.
 * (Business name, phone and payment gateway come from public.settings.)
 */

/** true: the policy pages carry the "DRAFT" banner and the [OWNER TO CONFIRM] marks. */
export const POLICIES_DRAFT: boolean = true;

export const OWNER_DETAILS = {
  /** SSM registration number. */
  ssmNo: '',
  /** Registered business address (not the spot where the truck parks). */
  address: '',
  email: '',
  /** Person or role handling data requests (privacy notice). */
  privacyContact: '',
  /** e.g. '1 February 2027'. Empty: no "Effective" line. */
  effectiveDate: '',
  /** Extra refund rules: claim deadline, refund timing, response time. */
  refundRules: ''
};
