import { createAuthClient } from "@neon/auth";
const url=__QC_AUTH_URL__;
const client=url?createAuthClient(url):null;
let cached=null;
window.QCIdentity={
  available:!!client,
  async session() {
    if(!client)return null;
    const {data,error}=await client.getSession();
    if(error)throw Error("Unable to check sign-in.");
    return data?.user?.id ? {id:data.user.id,name:data.user.name||data.user.email||"Signed in"} : null;
  },
  clearToken(){cached=null;},
  async token(expected) {
    if(cached?.owner===expected&&Date.now()<cached.until)return cached.token;
    if(!client)throw Error("Cloud sign-in unavailable.");
    const {data,error}=await client.getSession();
    if(error||data?.user?.id!==expected)throw Error("Sign in again to resume backup.");
    // The Neon SDK injects its signed JWT into the session response.
    // An opaque session token must never be sent to the backup API.
    const token=data.session?.token;
    if(typeof token!=="string"||!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)){
      throw Error("The sign-in service did not return a cloud backup token. Try again.");
    }
    cached={owner:expected,token,until:Date.now()+45000};
    return token;
  },
  async signIn() {
    if(!client)throw Error("Cloud sign-in unavailable.");
    const result=await client.signIn.social({provider:"google",callbackURL:window.location.origin+"/"});
    if(result?.error)throw Error(result.error.message||"Google sign-in failed.");
  },
  async signOut() {
    cached=null;
    if(!client)return;
    const result=await client.signOut();
    if(result?.error)throw Error("Sign-out failed. Try again online.");
  }
};
window.dispatchEvent(new Event("qc-identity-ready"));
