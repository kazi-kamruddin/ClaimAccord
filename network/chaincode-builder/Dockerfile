ARG GO_IMAGE=golang:1.26.12@sha256:5f240956f965ebed294243ca174e775f8357e25d3a7bce8923d69c0909b08f7f
FROM ${GO_IMAGE} AS patched-go
FROM hyperledger/fabric-ccenv:2.5.16@sha256:807493f095f65140ad4cd4543a824c9021a848c8c7aace9bec512e8545e870f1
USER root
ENV GOTOOLCHAIN=local GOMAXPROCS=1 GOFLAGS=-p=1 GOMEMLIMIT=256MiB GOGC=50
RUN rm -rf /usr/local/go
COPY --from=patched-go /usr/local/go /usr/local/go
RUN /usr/local/go/bin/go version
