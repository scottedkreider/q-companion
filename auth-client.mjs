import { createAuthClient } from "@neon/auth";
const url=__QC_AUTH_URL__;
const client=url?createAuthClient(url):null;
window.QCIdentity={
  available:!!client,
  async session() {
    if(!client)return null;
    const {data,error}=await client.getSession();
    if(error)throw Error("Unable to check sign-in.");
    return data?.user?.id ? {id:data.user.id,name:data.user.name||data.user.email||"Signed in"} : null;
  },
  async token(expected) {
    if(!client)throw Error("Cloud sign-in unavailable.");
    const {data,error}=await client.getSession();
    if(error||data?.user?.id!==expected)throw Error("Sign in again to resume backup.");
    const result=await client.token();
    if(result.error||!result.data?.token)throw Error("Sign in again to resume backup.");
    return result.data.token;
  },
  async signIn() {
    if(!client)throw Error("Cloud sign-in unavailable.");
    const result=await client.signIn.social({provider:"google",callbackURL:window.location.origin+"/"});
    if(result?.error)throw Error(result.error.message||"Google sign-in failed.");
  },
  async signOut() {
    if(!client)return;
    const result=await client.signOut();
    if(result?.error)throw Error("Sign-out failed. Try again online.");
  }
};
window.dispatchEvent(new Event("qc-identity-ready"));
