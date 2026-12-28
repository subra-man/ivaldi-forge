{{/*
Expand the name of the chart.
*/}}
{{- define "ivaldi.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "ivaldi.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/*
Truncated short commit SHA (<= 12 chars) safe for Kubernetes & Cloud Run labels.
*/}}
{{- define "ivaldi.shortSha" -}}
{{- default "dev" .Values.global.shortSha | toString | trunc 12 | trimSuffix "-" -}}
{{- end -}}

{{/*
Common labels applied to all resources.
*/}}
{{- define "ivaldi.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/part-of: {{ include "ivaldi.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
ivaldi.io/cloud: {{ default "local" .Values.global.cloud | quote }}
ivaldi.io/environment: {{ default "dev" .Values.global.environment | quote }}
ivaldi.io/commit-sha: {{ include "ivaldi.shortSha" . | quote }}
{{- with .Values.global.commonLabels }}
{{ toYaml . }}
{{- end }}
{{- end -}}

{{/*
ServiceAccount name.
*/}}
{{- define "ivaldi.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "ivaldi.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{/*
Workload resource name helper. Expects dict with "root" and "name".
*/}}
{{- define "ivaldi.workloadName" -}}
{{- printf "%s-%s" (include "ivaldi.fullname" .root) .name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Selector labels for a workload. Expects dict with "root" and "name".
*/}}
{{- define "ivaldi.selectorLabels" -}}
app.kubernetes.io/name: {{ .name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- end -}}

{{/*
Fully qualified image ref for a workload. Expects dict with "root" and "cfg".
*/}}
{{- define "ivaldi.image" -}}
{{- $tag := default .root.Values.global.imageTag .cfg.image.tag -}}
{{- if .root.Values.global.imageRegistry -}}
{{- printf "%s/%s:%s" (trimSuffix "/" .root.Values.global.imageRegistry) .cfg.image.repository $tag -}}
{{- else -}}
{{- printf "%s:%s" .cfg.image.repository $tag -}}
{{- end -}}
{{- end -}}
