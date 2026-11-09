import { render, screen } from '@testing-library/react';
import { AuthProvider, useAuth } from './auth';

function Account() {
  const { isAuthenticated, isLoading } = useAuth();
  return <p>{isAuthenticated && !isLoading ? 'Private jobs' : 'Blocked'}</p>;
}

describe('AuthProvider', () => {
  it('opens straight into the app with no sign-in', () => {
    render(<AuthProvider><Account /></AuthProvider>);
    expect(screen.getByText('Private jobs')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /LinkedIn/ })).not.toBeInTheDocument();
  });

  it('fails loudly when used outside the provider', () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Account />)).toThrow('useAuth must be used within AuthProvider');
    quiet.mockRestore();
  });
});
