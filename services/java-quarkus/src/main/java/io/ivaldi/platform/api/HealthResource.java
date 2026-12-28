package io.ivaldi.platform.api;

import io.ivaldi.platform.domain.PlatformModels.HealthStatus;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

@Path("/")
@Produces(MediaType.APPLICATION_JSON)
public class HealthResource {
    @GET
    @Path("/health")
    public Response health() {
        return Response.ok(new HealthStatus("ok")).build();
    }

    @GET
    @Path("/ready")
    public Response ready() {
        return Response.ok(new HealthStatus("ready")).build();
    }
}
