package insurance

import "testing"

func TestSourceIssuerRevocationRejectsOracleWorkerAuthority(t *testing.T) {
	c, ctx := medicalTestContext()
	r1Actor(ctx, "oracle", "oracle1")

	_, err := c.RevokeSourceIssuer(ctx, "hospital-his", 1)
	requireError(t, err, "issuer revocation requires Insurer or Auditor authority")
}
