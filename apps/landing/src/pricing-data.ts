import { CLOUD_SIGNUP_LINK, GITHUB_LINK } from "./constants";

export type BillingPeriod = "monthly" | "yearly";

export interface PricingTier {
  name: string;
  monthlyPrice: string;
  yearlyPrice: string;
  period: string;
  yearlyPeriod?: string;
  description: string;
  features: readonly string[];
  buttonText: string;
  buttonHref: string;
  buttonTarget?: "_blank";
  popular: boolean;
  showExternalIcon?: boolean;
}

export const PRICING_META_DESCRIPTION =
  "Karakeep pricing: free Cloud tier, Pro at $4/month ($40/year) with 50,000 bookmarks and 50GB storage, or self-host for free forever.";

export const YEARLY_SAVINGS_PERCENT = 17;

export const PRICING_TIERS: readonly PricingTier[] = [
  {
    name: "Free",
    monthlyPrice: "$0",
    yearlyPrice: "$0",
    period: "",
    description: "For trying Karakeep Cloud",
    features: [
      "50 bookmarks",
      "100MB storage",
      "All Karakeep features included",
      "AI tagging, full-text & semantic search",
      "Mobile, web & browser extensions",
    ],
    buttonText: "Start free",
    buttonHref: CLOUD_SIGNUP_LINK,
    buttonTarget: "_blank",
    popular: false,
  },
  {
    name: "Pro",
    monthlyPrice: "$4",
    yearlyPrice: "$40",
    period: "per month",
    yearlyPeriod: "per year",
    description: "For growing collections",
    features: [
      "50,000 bookmarks",
      "50GB storage",
      "All Karakeep features included",
      "AI tagging, full-text & semantic search",
      "Mobile, web & browser extensions",
      "Managed hosting & automatic updates",
    ],
    buttonText: "Get Started",
    buttonHref: CLOUD_SIGNUP_LINK,
    buttonTarget: "_blank",
    popular: true,
  },
  {
    name: "Self-Hosted",
    monthlyPrice: "Free",
    yearlyPrice: "Free",
    period: "forever",
    description: "For hosting on your own server",
    features: [
      "Unlimited bookmarks & storage",
      "All Karakeep features included",
      "Bring your own AI (OpenAI, Ollama, etc.)",
      "Complete control of your data",
      "Mobile, web & browser extensions",
      "Community support",
    ],
    buttonText: "View on GitHub",
    buttonHref: GITHUB_LINK,
    buttonTarget: "_blank",
    popular: false,
    showExternalIcon: true,
  },
  {
    name: "Corporate",
    monthlyPrice: "Custom",
    yearlyPrice: "Custom",
    period: "per seat",
    description: "For teams and organizations",
    features: [
      "Everything in Pro",
      "Custom deployment & domain",
      "Managed SSO setup",
      "User management",
      "Priority support",
    ],
    buttonText: "Contact Us",
    buttonHref: "mailto:support@karakeep.com",
    popular: false,
  },
];

export const PRICING_FAQS = [
  {
    question: "What happens to my data if I cancel?",
    answer:
      "Your account moves to the Free plan at the end of your billing period. Bookmarks above the Free quota stay available for 30 days so you can export them, after which they are deleted.",
  },
  {
    question: "Are there any restrictions in the self-hosted version?",
    answer:
      "No. The self-hosted version is free, open source, and includes every Karakeep feature. You provide the server, and your own AI provider (OpenAI-compatible API or local Ollama) if you enable AI tagging.",
  },
  {
    question: "Do I need my own AI API key on Karakeep Cloud?",
    answer:
      "No. AI tagging and semantic search are included on both Free and Pro Cloud plans with no extra setup.",
  },
  {
    question: "Do you offer refunds?",
    answer:
      "Yes, refunds are available within 7 days of your first payment. Just email support@karakeep.com.",
  },
  {
    question: "Can I move between Karakeep Cloud and self-hosted?",
    answer:
      "Yes. You can export your bookmarks at any time and import them into either a self-hosted instance or Karakeep Cloud.",
  },
  {
    question: "How should I contact you if I have any questions?",
    answer: "You can reach us at support@karakeep.com.",
  },
] as const;
