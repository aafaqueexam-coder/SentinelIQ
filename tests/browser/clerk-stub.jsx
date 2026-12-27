/** Replaces Clerk in the browser test. The person is signed in through a header that the browser adds. */
export const publishableKeyFromHost = (_host, key) => key;
export const ClerkProvider = ({ children }) => children;
export const Show = ({ when, children }) => (when === "signed-in" ? children : null);
export const useClerk = () => ({ addListener: () => () => {} });
export const SignIn = () => null;
export const SignUp = () => null;
export const UserButton = () => null;
export const SignOutButton = ({ children }) => children;
