import React, { lazy, Suspense, useState } from 'react';
import {
  Mail,
  Lock,
  Building,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  Truck,
  Warehouse,
  ArrowRight,
  ShieldCheck,
  KeyRound,
  ArrowLeft,
  Loader2,
  Copy,
  Check,
  Sparkles,
} from 'lucide-react';
import { Card, CardContent, CardHeader } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Tabs } from '../components/ui/tabs';
import { authPageService } from '../services/authPage.service';
import { getApiErrorMessage } from '../services/errors';
import { useAuth } from '../hooks/useAuth';
import { PageLoadingFallback } from '@/components/common/PageLoadingFallback';
import { UserRegisterModal } from '../components/UserRegisterModal';
import type { OrganizationType, User } from '../types/user.types';

const CURRENT_YEAR = new Date().getFullYear();

const ForgotPasswordPage = lazy(() => import('@/pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/pages/ResetPasswordPage'));

export type AuthTab = 'signin' | 'register' | 'forgot' | 'reset';

export interface AuthPageProps {
  initialTab?: AuthTab;
  resetToken?: string;
  inviteToken?: string;
  showInviteModal?: boolean;
  onSuccess?: (user: User, token: string) => void;
  onNavigate?: (route: 'carrier' | 'warehouse') => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  initialTab = 'signin',
  resetToken,
  inviteToken,
  showInviteModal = false,
  onSuccess,
  onNavigate,
}) => {
  const { login: setAuthContextUser } = useAuth();

  // Determine initial tab synchronously based on URL and props
  const getInitialTab = (): AuthTab => {
    if (initialTab && initialTab !== 'signin') {
      return initialTab;
    }
    if (typeof window !== 'undefined') {
      const path = window.location.pathname;
      if (resetToken || path.includes('reset-password')) {
        return 'reset';
      }
      if (path.includes('forgot-password')) {
        return 'forgot';
      }
    }
    return initialTab;
  };

  // Tab State: 'signin' | 'register' | 'forgot' | 'reset'
  const [activeTab, setActiveTab] = useState<AuthTab>(getInitialTab);

  // Common UI State
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState<boolean>(false);

  // User Register Modal (for invitation links)
  const [isInviteModalOpen, setIsInviteModalOpen] = useState<boolean>(() => {
    if (showInviteModal) return true;
    if (typeof window !== 'undefined') {
      return window.location.pathname.includes('accept-invite');
    }
    return false;
  });

  // The token is consumed and scrubbed from the URL by App before this renders.
  const effectiveInviteToken = inviteToken;

  // Sync invite modal if showInviteModal or URL changes
  React.useEffect(() => {
    if (showInviteModal) {
      setIsInviteModalOpen(true);
    } else if (
      typeof window !== 'undefined' &&
      window.location.pathname.includes('accept-invite')
    ) {
      setIsInviteModalOpen(true);
    }
  }, [showInviteModal]);

  // Handle invite modal success and redirect to AuthPage sign in
  const handleInviteSuccess = (registeredEmail?: string, message?: string) => {
    setIsInviteModalOpen(false);
    if (typeof window !== 'undefined') {
      // Replace the invite entry so Back cannot reopen a consumed token flow.
      window.history.replaceState(null, '', '/');
    }
    setActiveTab('signin');
    if (registeredEmail) {
      setSignInEmail(registeredEmail);
    }
    setSuccessMessage(
      message || 'Registration completed successfully! Please sign in with your new password.',
    );
  };

  const handleInviteClose = () => {
    setIsInviteModalOpen(false);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/');
    }
  };

  // Sign In Form State
  const [signInEmail, setSignInEmail] = useState<string>('');
  const [signInPassword, setSignInPassword] = useState<string>('');
  const [copiedAccountEmail, setCopiedAccountEmail] = useState<string | null>(null);

  const fillCredentials = (email: string) => {
    setSignInEmail(email);
    setSignInPassword('12345678');
    setErrorMessage(null);
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAccountEmail(text);
      setTimeout(() => setCopiedAccountEmail(null), 2000);
    } catch {
      // Fallback if clipboard API is restricted
    }
  };

  // Two-Factor Authentication challenge state (set when the backend replies requires2FA)
  const [pendingTempToken, setPendingTempToken] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string>('');
  const [totpCode, setTotpCode] = useState<string>('');

  const isTwoFactorStep = pendingTempToken !== null;

  /**
   * Syncs the final access token/user with the global auth context and routes
   * to the right dashboard. The token is kept in memory only; the refresh token
   * lives in the backend's HttpOnly cookie.
   */
  const completeSignIn = (token: string, user: User, successText: string) => {
    // Update global context (stores the access token in memory)
    setAuthContextUser(token, user);

    setSuccessMessage(successText);

    if (onSuccess) {
      onSuccess(user, token);
    }

    // Smooth redirection
    setTimeout(() => {
      handleDashboardRedirect(user);
    }, 500);
  };

  // Register Org Form State
  const [registerOrgType, setRegisterOrgType] = useState<OrganizationType>('CARRIER');
  const [registerOrgName, setRegisterOrgName] = useState<string>('');
  const [registerEmail, setRegisterEmail] = useState<string>('');
  const [registerPassword, setRegisterPassword] = useState<string>('');

  // Clear messages on tab change
  const handleTabChange = (tabId: string) => {
    setActiveTab(tabId as AuthTab);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  /**
   * Route user to their respective dashboard based on role and organization type.
   */
  const handleDashboardRedirect = (user: User) => {
    const targetRoute = authPageService.getDashboardRoute(user);

    if (onNavigate) {
      onNavigate(targetRoute);
    } else if (typeof window !== 'undefined') {
      window.location.href = targetRoute === 'carrier' ? '/carrier' : '/warehouse';
    }
  };

  /**
   * Form Submission: Sign In
   *
   * If the account has 2FA enabled the backend withholds the final JWT and
   * returns { requires2FA: true, tempToken }. We then switch the card into the
   * 6-digit code view and finish the handshake via handleVerify2FA.
   */
  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const validationError = authPageService.validateSignIn(signInEmail, signInPassword);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    try {
      setIsLoading(true);
      const result = await authPageService.signIn(signInEmail, signInPassword);

      // Backend responded with a 2FA challenge instead of a session token
      if (result.requiresTwoFactor) {
        setPendingTempToken(result.tempToken);
        setPendingEmail(result.email);
        setTotpCode('');
        setSuccessMessage(null);
        return;
      }

      completeSignIn(result.token, result.user, 'Login successful! Redirecting to dashboard...');
    } catch (err: unknown) {
      setErrorMessage(getApiErrorMessage(err, 'Login failed. Please check your credentials.'));
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Step 2 of the 2FA login flow: exchange the temp token + 6-digit TOTP code
   * for the final access JWT.
   */
  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!pendingTempToken) {
      setErrorMessage('Your 2FA session has expired. Please sign in again.');
      return;
    }

    const validationError = authPageService.validateTwoFactorCode(totpCode);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    try {
      setIsLoading(true);
      const session = await authPageService.verifyTwoFactor(pendingTempToken, totpCode);

      setPendingTempToken(null);
      setTotpCode('');
      completeSignIn(
        session.token,
        session.user,
        'Two-factor verification successful! Redirecting to dashboard...',
      );
    } catch (err: unknown) {
      // An expired temp token cannot be retried — send the user back to the password step.
      if (authPageService.isTwoFactorSessionExpired(err)) {
        setPendingTempToken(null);
        setTotpCode('');
        setErrorMessage('Your 2FA session expired. Please sign in again.');
      } else {
        setErrorMessage(
          getApiErrorMessage(err, 'That verification code was not accepted. Please try again.'),
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancel2FA = () => {
    setPendingTempToken(null);
    setPendingEmail('');
    setTotpCode('');
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  /**
   * Form Submission: Register Org
   */
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    // Validation
    const validationError = authPageService.validateRegistration({
      organizationName: registerOrgName,
      email: registerEmail,
      password: registerPassword,
    });
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    try {
      setIsLoading(true);
      const session = await authPageService.registerOrganization({
        organizationName: registerOrgName,
        organizationType: registerOrgType,
        email: registerEmail,
        password: registerPassword,
      });

      // Update global context (stores the access token in memory)
      setAuthContextUser(session.token, session.user);

      setSuccessMessage('Organization registered successfully! Setting up your workspace...');

      if (onSuccess) {
        onSuccess(session.user, session.token);
      }

      // Smooth redirection
      setTimeout(() => {
        handleDashboardRedirect(session.user);
      }, 600);
    } catch (err: unknown) {
      setErrorMessage(getApiErrorMessage(err, 'Registration failed. Please check your details.'));
    } finally {
      setIsLoading(false);
    }
  };

  if (activeTab === 'forgot') {
    return (
      <Suspense fallback={<PageLoadingFallback />}>
        <ForgotPasswordPage onBackToSignIn={() => handleTabChange('signin')} />
      </Suspense>
    );
  }

  if (activeTab === 'reset') {
    return (
      <Suspense fallback={<PageLoadingFallback />}>
        <ResetPasswordPage
          token={resetToken}
          onBackToSignIn={() => handleTabChange('signin')}
          onSuccess={() => handleTabChange('signin')}
        />
      </Suspense>
    );
  }

  return (
    <main className="min-h-screen bg-[#D9D9D9] flex flex-col justify-center items-center p-4 sm:p-6 lg:p-8">
      {/* Brand Header */}
      <div className="mb-6 text-center">
        <div className="inline-flex items-center justify-center space-x-2 mb-2">
          <div className="p-2.5 bg-[#2F4F4F] rounded-lg text-white shadow-md">
            <Warehouse className="w-6 h-6" />
          </div>
          <span className="text-3xl font-extrabold tracking-tight text-[#2F4F4F]">DockSlot</span>
        </div>
        <p className="text-sm font-medium text-gray-600">
          Intelligent Warehouse Dock Scheduling & Carrier Logistics
        </p>
      </div>

      {/* Main Centered White Card Container */}
      <Card className="w-full max-w-md bg-white shadow-xl rounded-lg border border-gray-300 overflow-hidden">
        <CardHeader className="text-center pb-2">
          <h1 className="text-xl font-bold text-[#2F4F4F]">
            {isTwoFactorStep
              ? 'Two-Factor Verification'
              : activeTab === 'signin'
                ? 'Sign In to Your Workspace'
                : 'Register New Organization'}
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            {isTwoFactorStep
              ? 'Enter the 6-digit code from your authenticator app to finish signing in'
              : activeTab === 'signin'
                ? 'Access real-time dock availability and manage yard schedules'
                : 'Create a top-level admin account for your carrier fleet or warehouse facility'}
          </p>

          {/* Interactive Tab Switcher (hidden while completing a 2FA challenge) */}
          {!isTwoFactorStep && (
            <div className="mt-5">
              <Tabs
                activeTab={activeTab}
                onChange={handleTabChange}
                ariaLabel="Authentication"
                tabs={[
                  { id: 'signin', label: 'Sign In' },
                  { id: 'register', label: 'Register Org' },
                ]}
              />
            </div>
          )}
        </CardHeader>

        <CardContent className="pt-4">
          {/* Error Banner */}
          {errorMessage && (
            <div
              id="auth-error"
              role="alert"
              className="mb-4 flex items-start space-x-3 p-3.5 bg-red-50 border border-red-200 rounded-md text-red-800 text-sm animate-in fade-in duration-200"
            >
              <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1 font-medium leading-tight">{errorMessage}</div>
            </div>
          )}

          {/* Success Banner */}
          {successMessage && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 flex items-start space-x-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-800 text-sm animate-in fade-in duration-200"
            >
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1 font-medium leading-tight">{successMessage}</div>
            </div>
          )}

          {/* Two-Factor Challenge View */}
          {isTwoFactorStep && (
            <form onSubmit={handleVerify2FA} className="space-y-4" noValidate>
              <div className="flex items-start space-x-3 p-3 bg-[#2F4F4F]/5 border border-[#2F4F4F]/15 rounded-md">
                <ShieldCheck className="w-5 h-5 text-[#2F4F4F] flex-shrink-0 mt-0.5" />
                <div className="text-xs text-gray-700 leading-snug">
                  <p className="font-semibold text-[#2F4F4F]">Password verified — one more step</p>
                  <p className="mt-0.5">
                    Open <strong>Google Authenticator</strong> and enter the current 6-digit code
                    for
                    <span className="font-medium"> {pendingEmail || 'your account'}</span>.
                  </p>
                </div>
              </div>

              <div>
                <Label htmlFor="signin-2fa-code" required>
                  Authentication Code
                </Label>
                <Input
                  id="signin-2fa-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  maxLength={6}
                  placeholder="123456"
                  icon={<KeyRound className="w-4 h-4" />}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  disabled={isLoading}
                  hasError={Boolean(errorMessage)}
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? 'auth-error' : undefined}
                  className="tracking-[0.4em] font-mono text-base"
                />
                <p className="text-[11px] text-gray-500 mt-1.5 flex items-center space-x-1">
                  <Loader2 className="w-3 h-3 animate-spin text-gray-400" />
                  <span>
                    Codes rotate every 30 seconds. This challenge expires 5 minutes after your
                    password was accepted.
                  </span>
                </p>
              </div>

              <Button type="submit" variant="primary" className="w-full mt-2" isLoading={isLoading}>
                <span>Verify & Sign In</span>
                {!isLoading && <ArrowRight className="w-4 h-4 ml-2" />}
              </Button>

              <button
                type="button"
                onClick={handleCancel2FA}
                disabled={isLoading}
                className="w-full flex items-center justify-center space-x-1.5 text-xs text-gray-500 hover:text-[#2F4F4F] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4F4F] rounded disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back to sign in</span>
              </button>
            </form>
          )}

          {/* Sign In View */}
          {activeTab === 'signin' && !isTwoFactorStep && (
            <form onSubmit={handleSignIn} className="space-y-4" noValidate>
              <div>
                <Label htmlFor="signin-email" required>
                  Email Address
                </Label>
                <Input
                  id="signin-email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="name@company.com"
                  icon={<Mail className="w-4 h-4" />}
                  value={signInEmail}
                  onChange={(e) => setSignInEmail(e.target.value)}
                  disabled={isLoading}
                  hasError={Boolean(errorMessage)}
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? 'auth-error' : undefined}
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="signin-password" required>
                    Password
                  </Label>
                  <button
                    type="button"
                    onClick={() => handleTabChange('forgot')}
                    className="text-xs text-[#2F4F4F] hover:underline font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4F4F] rounded"
                  >
                    Forgot password?
                  </button>
                </div>
                <Input
                  id="signin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="Enter your password"
                  icon={<Lock className="w-4 h-4" />}
                  value={signInPassword}
                  onChange={(e) => setSignInPassword(e.target.value)}
                  disabled={isLoading}
                  hasError={Boolean(errorMessage)}
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? 'auth-error' : undefined}
                  rightElement={
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-gray-400 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4F4F] rounded"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  }
                />
              </div>

              <Button type="submit" variant="primary" className="w-full mt-2" isLoading={isLoading}>
                <span>Sign In</span>
                {!isLoading && <ArrowRight className="w-4 h-4 ml-2" />}
              </Button>

              {/* Demo Credentials Section from README.md */}
              <div className="mt-5 pt-4 border-t border-gray-200">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-gray-700 flex items-center space-x-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>Demo Accounts (from README)</span>
                  </span>
                  <span className="text-[11px] font-mono text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">
                    Password: 12345678
                  </span>
                </div>
                <p className="text-[11px] text-gray-500 mb-2.5">
                  Click any demo account to auto-fill the login form:
                </p>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {[
                    {
                      role: 'Warehouse Admin',
                      org: 'Lanka Logistics Parks',
                      email: 'warehouse_admin@lankalogistics.com',
                      badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                    },
                    {
                      role: 'Dock Manager',
                      org: 'Lanka Logistics Parks',
                      email: 'dock_manager@lankalogistics.com',
                      badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                    },
                    {
                      role: 'Warehouse Admin',
                      org: 'Maas Distribution',
                      email: 'warehouse_admin@maasdistribution.com',
                      badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                    },
                    {
                      role: 'Dock Manager',
                      org: 'Maas Distribution',
                      email: 'dock_manager@maasdistribution.com',
                      badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                    },
                    {
                      role: 'Carrier Admin',
                      org: 'Ceylon Freight',
                      email: 'carrier_admin@ceylonfreight.com',
                      badge: 'bg-blue-50 text-blue-800 border-blue-200',
                    },
                    {
                      role: 'Dispatcher',
                      org: 'Ceylon Freight',
                      email: 'dispatcher1@ceylonfreight.com',
                      badge: 'bg-blue-50 text-blue-800 border-blue-200',
                    },
                    {
                      role: 'Dispatcher',
                      org: 'Ceylon Freight',
                      email: 'dispatcher2@ceylonfreight.com',
                      badge: 'bg-blue-50 text-blue-800 border-blue-200',
                    },
                    {
                      role: 'Carrier Admin',
                      org: 'Gulf Haulage',
                      email: 'carrier_admin@gulfhaulage.com',
                      badge: 'bg-blue-50 text-blue-800 border-blue-200',
                    },
                    {
                      role: 'Dispatcher',
                      org: 'Gulf Haulage',
                      email: 'dispatcher@gulfhaulage.com',
                      badge: 'bg-blue-50 text-blue-800 border-blue-200',
                    },
                  ].map((account) => (
                    <div
                      key={account.email}
                      className="group flex items-center justify-between p-2 rounded-md border border-gray-200 bg-gray-50/70 hover:bg-gray-100 hover:border-gray-300 transition-colors text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => fillCredentials(account.email)}
                        className="flex-1 text-left min-w-0 pr-2 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#2F4F4F] rounded"
                        title="Click to fill credentials"
                      >
                        <div className="flex items-center space-x-1.5 flex-wrap">
                          <span className={`px-1.5 py-0.2 rounded border text-[10px] font-semibold ${account.badge}`}>
                            {account.role}
                          </span>
                          <span className="text-gray-500 text-[10px] truncate max-w-[140px]">
                            {account.org}
                          </span>
                        </div>
                        <div className="font-mono text-gray-800 font-medium text-[11px] mt-0.5 truncate group-hover:text-[#2F4F4F]">
                          {account.email}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => copyToClipboard(account.email)}
                        title="Copy email"
                        aria-label={`Copy ${account.email}`}
                        className="text-gray-400 hover:text-gray-700 p-1 rounded hover:bg-gray-200 focus:outline-none shrink-0"
                      >
                        {copiedAccountEmail === account.email ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </form>
          )}

          {/* Register Org View */}
          {activeTab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4" noValidate>
              {/* Organization Type Selector */}
              <div>
                <Label htmlFor="register-org-type" required>
                  Organization Type
                </Label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                    <Building className="w-4 h-4" />
                  </div>
                  <select
                    id="register-org-type"
                    value={registerOrgType}
                    onChange={(e) => setRegisterOrgType(e.target.value as OrganizationType)}
                    required
                    disabled={isLoading}
                    aria-invalid={Boolean(errorMessage)}
                    aria-describedby={errorMessage ? 'auth-error' : undefined}
                    className="w-full rounded-md border border-gray-300 pl-10 pr-8 py-2 text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#2F4F4F] focus:border-[#2F4F4F] transition-colors"
                  >
                    <option value="CARRIER">Carrier / Fleet Operator (CARRIER)</option>
                    <option value="WAREHOUSE_OPERATOR">
                      Warehouse Operator (WAREHOUSE_OPERATOR)
                    </option>
                  </select>
                </div>
                <p className="text-[11px] text-gray-500 mt-1 flex items-center space-x-1">
                  {registerOrgType === 'CARRIER' ? (
                    <>
                      <Truck className="w-3.5 h-3.5 text-[#2F4F4F] inline mr-1" />
                      <span>
                        Grants CARRIER_ADMIN role to manage trucks, dispatchers & bookings.
                      </span>
                    </>
                  ) : (
                    <>
                      <Warehouse className="w-3.5 h-3.5 text-[#2F4F4F] inline mr-1" />
                      <span>
                        Grants WAREHOUSE_ADMIN role to configure docks, slots & maintenance.
                      </span>
                    </>
                  )}
                </p>
              </div>

              {/* Organization Name */}
              <div>
                <Label htmlFor="register-org-name" required>
                  Organization Name
                </Label>
                <Input
                  id="register-org-name"
                  type="text"
                  required
                  placeholder={
                    registerOrgType === 'CARRIER'
                      ? 'e.g., Global Freight Line'
                      : 'e.g., Rotterdam Port Logistics Center'
                  }
                  icon={<Building className="w-4 h-4" />}
                  value={registerOrgName}
                  onChange={(e) => setRegisterOrgName(e.target.value)}
                  disabled={isLoading}
                  hasError={Boolean(errorMessage)}
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? 'auth-error' : undefined}
                />
              </div>

              {/* Email Address */}
              <div>
                <Label htmlFor="register-email" required>
                  Admin Email Address
                </Label>
                <Input
                  id="register-email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="admin@yourcompany.com"
                  icon={<Mail className="w-4 h-4" />}
                  value={registerEmail}
                  onChange={(e) => setRegisterEmail(e.target.value)}
                  disabled={isLoading}
                  hasError={Boolean(errorMessage)}
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? 'auth-error' : undefined}
                />
              </div>

              {/* Password */}
              <div>
                <Label htmlFor="register-password" required>
                  Password (min. 8 characters)
                </Label>
                <Input
                  id="register-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  placeholder="Create a strong password"
                  icon={<Lock className="w-4 h-4" />}
                  value={registerPassword}
                  onChange={(e) => setRegisterPassword(e.target.value)}
                  disabled={isLoading}
                  hasError={Boolean(errorMessage)}
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? 'auth-error' : undefined}
                  rightElement={
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-gray-400 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4F4F] rounded"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  }
                />
              </div>

              <Button type="submit" variant="primary" className="w-full mt-2" isLoading={isLoading}>
                <span>Register Organization</span>
                {!isLoading && <ArrowRight className="w-4 h-4 ml-2" />}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Footer Info */}
      <div className="mt-8 text-center text-xs text-gray-500">
        &copy; {CURRENT_YEAR} DockSlot Inc. Multi-tenant Logistics Platform.
      </div>

      {/* User Registration Modal for Invitations */}
      <UserRegisterModal
        isOpen={isInviteModalOpen}
        token={effectiveInviteToken}
        onClose={handleInviteClose}
        onSuccess={handleInviteSuccess}
      />
    </main>
  );
};

export default AuthPage;
