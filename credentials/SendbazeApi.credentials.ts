// credentials/SendbazeApi.credentials.ts
/**
 * A Sendbaze API key (live `sk_live_…` or test `sk_test_…`), sent as a bearer token. The
 * credential test calls GET /v1/usage, which every key may read.
 */
import type {
  IAuthenticateGeneric,
  ICredentialTestRequest,
  ICredentialType,
  Icon,
  INodeProperties,
} from "n8n-workflow";

export class SendbazeApi implements ICredentialType {
  name = "sendbazeApi";

  displayName = "Sendbaze API";

  documentationUrl = "https://docs.sendbaze.com/resources/n8n";

  icon: Icon = {
    light: "file:../nodes/Sendbaze/sendbaze.svg",
    dark: "file:../nodes/Sendbaze/sendbaze.dark.svg",
  };

  properties: INodeProperties[] = [
    {
      displayName: "API Key",
      name: "apiKey",
      type: "string",
      typeOptions: { password: true },
      default: "",
      required: true,
      description:
        "A key from the API keys page of your Sendbaze dashboard. A test key (sk_test_…) validates and stores messages without sending them.",
    },
    {
      displayName: "Base URL",
      name: "baseUrl",
      type: "string",
      default: "https://api.sendbaze.com",
      description: "Leave as is unless Sendbaze support told you otherwise.",
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: "generic",
    properties: {
      headers: {
        Authorization: "=Bearer {{$credentials.apiKey}}",
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: "={{$credentials.baseUrl}}",
      url: "/v1/usage",
    },
  };
}
