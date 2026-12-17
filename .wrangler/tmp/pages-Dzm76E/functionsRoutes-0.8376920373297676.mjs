import { onRequestPost as __api_contact_js_onRequestPost } from "/workspace/actual-it-website/functions/api/contact.js"
import { onRequestGet as __api_contact_config_js_onRequestGet } from "/workspace/actual-it-website/functions/api/contact-config.js"
import { onRequest as __api_contact_js_onRequest } from "/workspace/actual-it-website/functions/api/contact.js"
import { onRequest as ___middleware_js_onRequest } from "/workspace/actual-it-website/functions/_middleware.js"

export const routes = [
    {
      routePath: "/api/contact",
      mountPath: "/api",
      method: "POST",
      middlewares: [],
      modules: [__api_contact_js_onRequestPost],
    },
  {
      routePath: "/api/contact-config",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_contact_config_js_onRequestGet],
    },
  {
      routePath: "/api/contact",
      mountPath: "/api",
      method: "",
      middlewares: [],
      modules: [__api_contact_js_onRequest],
    },
  {
      routePath: "/",
      mountPath: "/",
      method: "",
      middlewares: [___middleware_js_onRequest],
      modules: [],
    },
  ]