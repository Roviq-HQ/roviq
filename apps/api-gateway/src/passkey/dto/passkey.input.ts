import { Field, InputType } from '@nestjs/graphql';
import { AUTH_SCOPE_VALUES } from '@roviq/common-types';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { GraphQLJSON } from 'graphql-type-json';
import { AuthScope } from '../../auth/dto/auth-scope.enum.ts';

@InputType({
  description: 'Password confirmation required before issuing a WebAuthn registration challenge.',
})
export class GeneratePasskeyRegistrationInput {
  @Field({
    description: "User's current account password — confirmed before issuing a passkey challenge.",
  })
  @IsString()
  @IsNotEmpty()
  password!: string;
}

@InputType({
  description: 'WebAuthn registration response returned by the browser authenticator.',
})
export class VerifyPasskeyRegistrationInput {
  @Field(() => GraphQLJSON, {
    description:
      'Public-key credential response object from navigator.credentials.create() — pass the full JSON as-is.',
  })
  @IsNotEmpty()
  credential!: RegistrationResponseJSON;

  @Field({
    nullable: true,
    description: 'Human-readable label for this passkey, e.g. "MacBook Touch ID". Max 100 chars.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;
}

@InputType({
  description: 'WebAuthn authentication response returned by the browser authenticator.',
})
export class VerifyPasskeyAuthInput {
  @Field({ description: 'Challenge ID returned by the generatePasskeyAuthentication query.' })
  @IsString()
  @IsNotEmpty()
  challengeId!: string;

  @Field(() => GraphQLJSON, {
    description:
      'Public-key credential response object from navigator.credentials.get() — pass the full JSON as-is.',
  })
  @IsNotEmpty()
  credential!: AuthenticationResponseJSON;

  @Field(() => AuthScope, {
    description:
      'The portal being signed in to. The account behind the passkey needs an active membership there.',
  })
  @IsIn(AUTH_SCOPE_VALUES)
  portal!: AuthScope;
}
