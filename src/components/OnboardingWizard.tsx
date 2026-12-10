import React, { useState } from 'react';
import { api } from '../lib/api';
import { VerificationCaseDetailDTO } from '../shared/types';
import { ArrowRight, CheckCircle2, FileText, ShieldCheck } from 'lucide-react';

interface OnboardingWizardProps {
  onCompleted: (createdCase: VerificationCaseDetailDTO) => void;
  onCancel: () => void;
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  onCompleted,
  onCancel,
}) => {
  const [step, setStep] = useState(1);
  const [caseType, setCaseType] = useState<'KYB' | 'KYC'>('KYB');
  const [jurisdiction, setJurisdiction] = useState('DE');
  const [externalRef, setExternalRef] = useState(
    `ONB-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
  );

  // Business Details
  const [legalName, setLegalName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [legalForm, setLegalForm] = useState('GmbH');
  const [registeredAddress, setRegisteredAddress] = useState('');
  const [businessActivity, setBusinessActivity] = useState('');
  const [industryRiskCode, setIndustryRiskCode] = useState('STANDARD_SAAS');

  // Representative / Subject
  const [repName, setRepName] = useState('');
  const [repEmail, setRepEmail] = useState('');
  const [repDob, setRepDob] = useState('1986-04-12');
  const [repNationality, setRepNationality] = useState('DE');
  const [repDocNumber, setRepDocNumber] = useState('P90218412');
  const [repDocExpiry, setRepDocExpiry] = useState('2030-05-01');
  const [repOwnership, setRepOwnership] = useState(60);

  // UBO
  const [secondUboName, setSecondUboName] = useState('');
  const [secondUboOwnership, setSecondUboOwnership] = useState(40);
  const [secondUboNationality, setSecondUboNationality] = useState('NL');

  // Document & Consent
  const [attachSampleDoc, setAttachSampleDoc] = useState(true);
  const [consentAccepted, setConsentAccepted] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fillDemoEntity = () => {
    setCaseType('KYB');
    setJurisdiction('DE');
    setLegalName('Helios Robotics GmbH');
    setRegistrationNumber('HRB 441920 B');
    setLegalForm('GmbH');
    setRegisteredAddress('Torstrasse 88, 10119 Berlin, Germany');
    setBusinessActivity('Industrial Warehouse Automation SaaS');
    setIndustryRiskCode('STANDARD_SAAS');
    setRepName('Lukas Meyer');
    setRepEmail('lukas@helios-robotics.de');
    setRepOwnership(65);
    setSecondUboName('Hannah Lindner');
    setSecondUboOwnership(35);
    setSecondUboNationality('DE');
  };

  const handleSubmitAll = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const subjects = [
        {
          subjectType: caseType === 'KYC' ? 'INDIVIDUAL' : 'REPRESENTATIVE',
          fullName: repName,
          email: repEmail,
          dateOfBirth: repDob,
          nationality: repNationality,
          idDocumentType: 'PASSPORT',
          idDocumentNumber: repDocNumber,
          idExpiryDate: repDocExpiry,
          isAuthorizedRepresentative: true,
          ownershipPercent: caseType === 'KYB' ? repOwnership : undefined,
          isDirector: caseType === 'KYB',
        },
      ];

      if (caseType === 'KYB' && secondUboName.trim()) {
        subjects.push({
          subjectType: 'UBO',
          fullName: secondUboName.trim(),
          email: undefined as unknown as string,
          dateOfBirth: '1982-08-20',
          nationality: secondUboNationality,
          idDocumentType: 'PASSPORT',
          idDocumentNumber: 'P77120311',
          idExpiryDate: '2031-01-15',
          isAuthorizedRepresentative: false,
          ownershipPercent: secondUboOwnership,
          isDirector: false,
        });
      }

      const idempotencyKey = `onb_${externalRef}`;
      const created = await api.createCase(
        {
          externalRef,
          caseType,
          jurisdiction,
          subjectTitle: caseType === 'KYB' ? legalName : repName,
          business:
            caseType === 'KYB'
              ? {
                  legalName,
                  registrationNumber,
                  incorporationCountry: jurisdiction,
                  legalForm,
                  registeredAddress,
                  operatingCountries: [jurisdiction],
                  businessActivity,
                  industryRiskCode,
                  expectedSaasUse: 'B2B API Onboarding & Treasury',
                }
              : undefined,
          subjects,
        },
        idempotencyKey,
      );

      const caseId = created.case.caseInfo.id;

      if (attachSampleDoc) {
        await api.uploadDocument(caseId, {
          documentType:
            caseType === 'KYB' ? 'CERTIFICATE_OF_INCORPORATION' : 'PASSPORT_OR_NATIONAL_ID',
          filename:
            caseType === 'KYB' ? 'incorporation_certificate.txt' : 'passport_identity_extract.txt',
          mimeType: 'text/plain',
          contentText:
            caseType === 'KYB'
              ? `CERTIFICATE OF INCORPORATION\nLegal Name: ${legalName}\nRegistration Number: ${registrationNumber}\nIncorporation Country: ${jurisdiction}\nRegistered Address: ${registeredAddress}\nDirectors: ${repName}`
              : `PASSPORT DOCUMENT\nFull Name: ${repName}\nNationality: ${repNationality}\nDOB: ${repDob}\nExpiry Date: ${repDocExpiry}`,
          runAiExtraction: true,
        });

        if (caseType === 'KYB') {
          await api.uploadDocument(caseId, {
            documentType: 'UBO_DECLARATION',
            filename: 'ubo_declaration.txt',
            mimeType: 'text/plain',
            contentText: `UBO DECLARATION\nCompany: ${legalName}\nBeneficial Owner 1: ${repName} (${repOwnership}%)\n${secondUboName ? `Beneficial Owner 2: ${secondUboName} (${secondUboOwnership}%)` : ''}`,
            runAiExtraction: false,
          });
        }
      }

      const verified = await api.submitCase(caseId);
      onCompleted(verified.case);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Onboarding submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Customer Onboarding & Verification Intake
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Collects policy-required attributes, creates private document records, and triggers
            asynchronous verification checks.
          </p>
        </div>
        <button
          type="button"
          onClick={fillDemoEntity}
          className="px-3 py-1.5 text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50 rounded-md hover:bg-blue-100 whitespace-nowrap"
        >
          Prefill Sample KYB
        </button>
      </div>

      {/* Stepper */}
      <div className="grid grid-cols-4 gap-2 text-xs">
        {[
          [1, '1. Scope & Jurisdiction'],
          [2, '2. Entity & Subject'],
          [3, '3. Ownership & UBOs'],
          [4, '4. Documents & Submit'],
        ].map(([num, label]) => (
          <button
            key={String(num)}
            type="button"
            onClick={() => setStep(Number(num))}
            className={`py-2 px-3 rounded-md border text-left font-medium transition-colors ${
              step === Number(num)
                ? 'border-blue-700 bg-blue-50 text-blue-800'
                : step > Number(num)
                  ? 'border-emerald-200 bg-emerald-50/50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 border border-red-200 bg-red-50 rounded text-xs text-red-800">
          {error}
        </div>
      )}

      <div className="border border-slate-200 bg-white rounded-lg p-6 space-y-5">
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <label className="block font-medium text-slate-700">
                Verification Type
                <select
                  value={caseType}
                  onChange={(e) => setCaseType(e.target.value as 'KYB' | 'KYC')}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="KYB">KYB (Business Entity)</option>
                  <option value="KYC">KYC (Individual Customer)</option>
                </select>
              </label>
              <label className="block font-medium text-slate-700">
                Primary Jurisdiction
                <select
                  value={jurisdiction}
                  onChange={(e) => setJurisdiction(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="DE">DE — Germany (EU Policy Pack)</option>
                  <option value="NL">NL — Netherlands (EU Policy Pack)</option>
                  <option value="FR">FR — France (EU Policy Pack)</option>
                  <option value="UK">UK — United Kingdom (UK PSC Policy)</option>
                  <option value="BVI">BVI — Elevated Risk Jurisdiction</option>
                </select>
              </label>
              <label className="block font-medium text-slate-700">
                External Reference ID
                <input
                  type="text"
                  value={externalRef}
                  onChange={(e) => setExternalRef(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </label>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded text-xs text-slate-600">
              Policy resolution will snapshot the active Example Policy Pack for{' '}
              <span className="font-mono font-semibold text-slate-900">
                {jurisdiction} / {caseType}
              </span>{' '}
              and enforce any stricter tenant-level thresholds automatically.
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5 text-xs">
            {caseType === 'KYB' && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Legal Business Entity</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="block font-medium text-slate-700">
                    Legal Business Name
                    <input
                      type="text"
                      value={legalName}
                      onChange={(e) => setLegalName(e.target.value)}
                      placeholder="e.g. Helios Robotics GmbH"
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </label>
                  <label className="block font-medium text-slate-700">
                    Registration Number (include DISSOLVED to test failure)
                    <input
                      type="text"
                      value={registrationNumber}
                      onChange={(e) => setRegistrationNumber(e.target.value)}
                      placeholder="e.g. HRB 441920 B"
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                    />
                  </label>
                  <label className="block font-medium text-slate-700">
                    Legal Form
                    <input
                      type="text"
                      value={legalForm}
                      onChange={(e) => setLegalForm(e.target.value)}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </label>
                  <label className="block font-medium text-slate-700">
                    Industry Risk Sector
                    <select
                      value={industryRiskCode}
                      onChange={(e) => setIndustryRiskCode(e.target.value)}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                    >
                      <option value="STANDARD_SAAS">Standard B2B SaaS</option>
                      <option value="FINTECH_PAYMENTS">Fintech & Payments</option>
                      <option value="CRYPTO_EXCHANGE">Crypto / Digital Assets (High Risk)</option>
                    </select>
                  </label>
                  <label className="md:col-span-2 block font-medium text-slate-700">
                    Registered Address
                    <input
                      type="text"
                      value={registeredAddress}
                      onChange={(e) => setRegisteredAddress(e.target.value)}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </label>
                  <label className="md:col-span-2 block font-medium text-slate-700">
                    Business Activity
                    <input
                      type="text"
                      value={businessActivity}
                      onChange={(e) => setBusinessActivity(e.target.value)}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="space-y-3 pt-2 border-t border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                {caseType === 'KYB' ? 'Authorized Representative' : 'Individual Applicant'}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="block font-medium text-slate-700">
                  Full Name (include "Petrov" to trigger PEP hit)
                  <input
                    type="text"
                    value={repName}
                    onChange={(e) => setRepName(e.target.value)}
                    placeholder="e.g. Lukas Meyer"
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  Email
                  <input
                    type="email"
                    value={repEmail}
                    onChange={(e) => setRepEmail(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  Nationality
                  <input
                    type="text"
                    value={repNationality}
                    onChange={(e) => setRepNationality(e.target.value.toUpperCase())}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  Date of Birth
                  <input
                    type="date"
                    value={repDob}
                    onChange={(e) => setRepDob(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  Passport / ID Number
                  <input
                    type="text"
                    value={repDocNumber}
                    onChange={(e) => setRepDocNumber(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  ID Expiry Date
                  <input
                    type="date"
                    value={repDocExpiry}
                    onChange={(e) => setRepDocExpiry(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4 text-xs">
            <h3 className="text-sm font-semibold text-slate-900">
              Shareholders & Ultimate Beneficial Owners
            </h3>
            {caseType === 'KYC' ? (
              <p className="text-slate-600">
                Individual KYC cases do not require corporate ownership declarations. Proceed to
                document upload.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block font-medium text-slate-700">
                  Representative Equity % ({repName || 'Primary Rep'})
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={repOwnership}
                    onChange={(e) => setRepOwnership(Number(e.target.value))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono tabular-nums"
                  />
                </label>
                <div />
                <label className="block font-medium text-slate-700">
                  Additional UBO / Shareholder Name
                  <input
                    type="text"
                    value={secondUboName}
                    onChange={(e) => setSecondUboName(e.target.value)}
                    placeholder="Optional second UBO"
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  Additional UBO Equity %
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={secondUboOwnership}
                    onChange={(e) => setSecondUboOwnership(Number(e.target.value))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileText className="w-4 h-4 text-slate-500" />
              <span>Supporting Documents & Legal Consent</span>
            </div>
            <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-md cursor-pointer">
              <input
                type="checkbox"
                checked={attachSampleDoc}
                onChange={(e) => setAttachSampleDoc(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-slate-900">
                  Generate & Upload Required Supporting Documents to Private Storage
                </div>
                <div className="text-slate-500 mt-0.5">
                  Uploads SHA-256 verified incorporation/identity evidence and runs Gemini AI
                  structured extraction.
                </div>
              </div>
            </label>
            <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-md cursor-pointer">
              <input
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-slate-900">
                  Consent & Legal Basis Confirmation
                </div>
                <div className="text-slate-500 mt-0.5">
                  I confirm authority to submit entity and beneficial owner details for KYB/KYC
                  verification and watchlist screening.
                </div>
              </div>
            </label>
          </div>
        )}

        <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={() => (step === 1 ? onCancel() : setStep(step - 1))}
            className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
          >
            {step === 1 ? 'Cancel' : 'Previous'}
          </button>

          {step < 4 ? (
            <button
              type="button"
              onClick={() => setStep(step + 1)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
            >
              <span>Next Step</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={
                submitting ||
                !consentAccepted ||
                !repName.trim() ||
                (caseType === 'KYB' && (!legalName.trim() || !registrationNumber.trim()))
              }
              onClick={handleSubmitAll}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {submitting ? 'Creating & Verifying...' : 'Submit Case & Execute Checks'}
              </span>
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 text-xs text-slate-500">
        <CheckCircle2 className="w-4 h-4 text-slate-400" />
        <span>
          Idempotency key <span className="font-mono">onb_{externalRef}</span> prevents duplicate
          case creation on retries.
        </span>
      </div>
    </div>
  );
};
