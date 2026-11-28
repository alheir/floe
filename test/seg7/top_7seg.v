`default_nettype none

// Muestra "1234" en un display multiplexado manejado directo por el FPGA. Nombres que no siguen
// ninguna convención y los ánodos en cuatro puertos sueltos, activos en 0: el cableado sale del
// upduino.json de esta carpeta.
module top_7seg (
    output wire [6:0] ss,               // a..g, activos en 1
    output wire k0, k1, k2, k3          // ánodos, activos en 0
);
    wire clk;
    SB_HFOSC #(.CLKHF_DIV("0b00")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(clk));

    reg [13:0] n = 14'd0;
    always @(posedge clk) n <= n + 14'd1;
    wire [1:0] d = n[13:12];

    assign {k3, k2, k1, k0} = ~(4'b0001 << d);
    assign ss = d == 2'd0 ? 7'h06 : d == 2'd1 ? 7'h5b : d == 2'd2 ? 7'h4f : 7'h66;
endmodule
