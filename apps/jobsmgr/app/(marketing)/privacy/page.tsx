import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'Privacy Policy for JobsMgr',
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  const updated = 'March 2026';

  return (
    <article className="marketing-prose mx-auto px-6 py-16 text-text-primary">
      <h1>Privacy Policy</h1>
      <p className="text-sm text-text-secondary">Last updated: {updated}</p>

      <Section title="1. Who we are">
        <p>
          JobsMgr (&ldquo;we&rdquo;, &ldquo;us&rdquo;) operates the job-search automation platform at app.jobsmgr.pro. This
          policy explains what personal data we collect, why we collect it, and the rights available to you.
        </p>
      </Section>

      <Section title="2. What we collect">
        <p>
          <strong>Account data:</strong> name, email address, and authentication identifiers provided via Auth0.
        </p>
        <p>
          <strong>Profile data:</strong> career information you enter, including target roles, locations, skills, CV
          content, work history, and salary preferences.
        </p>
        <p>
          <strong>Usage data:</strong> scan history, job interactions, application pipeline status, and AI credit
          consumption.
        </p>
        <p>
          <strong>Billing data:</strong> subscription plan and payment status. Full card details are processed and
          stored by Stripe; we do not store card numbers.
        </p>
        <p>
          <strong>Communications:</strong> emails sent through the platform and referral codes.
        </p>
        <p>
          <strong>Technical data:</strong> IP address, browser type, request logs, and error events.
        </p>
      </Section>

      <Section title="3. How we use your data">
        <ul>
          <li>To provide and improve the service, including job discovery, scoring, and AI material generation.</li>
          <li>To process payments and manage subscriptions through Stripe.</li>
          <li>To send transactional emails such as account notices and receipts.</li>
          <li>To monitor abuse, maintain security, and debug problems.</li>
        </ul>
      </Section>

      <Section title="4. Sharing">
        <p>
          We share data only with service providers necessary to operate JobsMgr, including Auth0 for authentication,
          Stripe for billing, and our hosting and infrastructure providers. We do not sell personal data.
        </p>
      </Section>

      <Section title="5. Retention">
        <p>
          We retain personal data while your account remains active. When you request deletion, we delete personal data
          immediately or within 30 days of account termination, unless we must retain it for legal or tax purposes.
        </p>
      </Section>

      <Section title="6. Cookies">
        <p>
          We use essential cookies for authentication, session management, and referral attribution. We do not use
          third-party advertising cookies.
        </p>
      </Section>

      <Section title="7. Your rights">
        <p>Depending on your location, you may have the right to access, correct, delete, restrict, or port your data.</p>
        <p>
          To exercise any right, email{' '}
          <a href="mailto:privacy@jobsmgr.pro" className="text-primary hover:underline">
            privacy@jobsmgr.pro
          </a>
          . We will respond within 30 days.
        </p>
      </Section>

      <Section title="8. Email communications">
        <p>
          We send transactional emails required to operate the service, plus optional digest and alert emails. You can
          unsubscribe from optional emails any time.
        </p>
      </Section>

      <Section title="9. Referral programme">
        <p>
          If you participate in the referral programme, we store a referral code associated with your account until the
          account is deleted.
        </p>
      </Section>

      <Section title="10. Security">
        <p>
          We use industry-standard security measures, including TLS in transit and encrypted storage where applicable.
          No system is perfectly secure, but we work to protect your data.
        </p>
      </Section>

      <Section title="11. International transfers">
        <p>
          Because our service providers may operate in different regions, your data may be processed outside your
          country of residence. We take steps to ensure appropriate safeguards where required.
        </p>
      </Section>

      <Section title="12. Changes">
        <p>
          We may update this policy from time to time. If changes are material, we will provide notice where
          appropriate.
        </p>
      </Section>

      <Section title="13. Contact">
        <p>
          Privacy enquiries:{' '}
          <a href="mailto:privacy@jobsmgr.pro" className="text-primary hover:underline">
            privacy@jobsmgr.pro
          </a>
        </p>
      </Section>
    </article>
  );
}
