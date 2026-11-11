import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description: 'Terms of Service for JobsMgr',
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

export default function TermsPage() {
  const updated = 'March 2026';

  return (
    <article className="marketing-prose mx-auto px-6 py-16 text-text-primary">
      <h1>Terms of Service</h1>
      <p className="text-sm text-text-secondary">Last updated: {updated}</p>

      <Section title="1. Acceptance">
        <p>
          By creating an account or using JobsMgr (&ldquo;the Service&rdquo;), you agree to these Terms. If you do not
          agree, do not use the Service.
        </p>
      </Section>

      <Section title="2. Description of the service">
        <p>
          JobsMgr is a job-search automation platform that discovers, scores, tracks, and helps tailor applications.
          The Service is provided by JobsMgr (&ldquo;we&rdquo;, &ldquo;us&rdquo;).
        </p>
      </Section>

      <Section title="3. Eligibility">
        <p>
          You must be at least 18 years old and legally able to enter into a binding agreement. By using the Service,
          you represent that you meet these requirements.
        </p>
      </Section>

      <Section title="4. Accounts">
        <p>
          You are responsible for keeping your account credentials confidential and for all activity under your
          account. Authentication is handled by Auth0.
        </p>
      </Section>

      <Section title="5. Billing and subscriptions">
        <p>
          Paid subscriptions are billed through Stripe. Prices shown at checkout may change with notice. Subscriptions
          auto-renew unless cancelled before the renewal date. Refunds are handled case by case.
        </p>
      </Section>

      <Section title="6. AI credits">
        <p>
          AI credits are consumed per use and do not roll over. You are responsible for reviewing any AI-generated
          content before using it.
        </p>
      </Section>

      <Section title="7. Data sources">
        <p>
          Job listings may be sourced from publicly available boards and data providers, including LinkedIn, Indeed,
          RemoteOK, and Glassdoor. We do not guarantee the accuracy or completeness of third-party listings.
        </p>
      </Section>

      <Section title="8. Intellectual property">
        <p>
          You retain ownership of the content you upload, such as CVs, cover letters, and profile data. You grant us a
          limited licence to process that content to provide the Service. We retain ownership of the platform and our
          original content.
        </p>
      </Section>

      <Section title="9. Termination">
        <p>
          You may cancel your account at any time from billing settings. We may suspend or terminate accounts that
          violate these Terms. When an account is deleted, personal data will be deleted according to the Privacy
          Policy, subject to legal obligations.
        </p>
      </Section>

      <Section title="10. Disclaimers">
        <p>
          The Service is provided &ldquo;as is&rdquo; without warranties of any kind. We do not guarantee job placement,
          interview requests, or employment outcomes.
        </p>
      </Section>

      <Section title="11. Limitation of liability">
        <p>
          To the maximum extent permitted by law, our total liability for any claim arising from the Service will not
          exceed the amount you paid us in the three months before the claim.
        </p>
      </Section>

      <Section title="12. Governing law">
        <p>
          These Terms are governed by the laws of England and Wales, and disputes will be resolved in the courts of
          England and Wales.
        </p>
      </Section>

      <Section title="13. Changes">
        <p>
          We may update these Terms from time to time. If changes are material, we will notify you by email where
          appropriate.
        </p>
      </Section>

      <Section title="14. Contact">
        <p>Questions? Email support@jobsmgr.pro.</p>
      </Section>
    </article>
  );
}
