`default_nettype none

// Teclado con las columnas inactivas en Z (la activa en 0): code guarda {columna, fila} de la tecla.
// Si la Z se leyera como 0, las cuatro columnas estarían activas y la columna saldría mal.
module top_kz (
    input  wire [3:0] row,
    output wire [3:0] col,
    output wire [3:0] code
);
    wire clk;
    SB_HFOSC #(.CLKHF_DIV("0b00")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(clk));

    wire [3:0] row_pin;
    SB_IO #(.PIN_TYPE(6'b0000_01), .PULLUP(1'b1)) io_row [3:0] (.PACKAGE_PIN(row), .D_IN_0(row_pin));

    reg [9:0] t = 10'd0;
    reg [1:0] c = 2'd0;
    reg [3:0] k = 4'd0;
    wire [1:0] f = !row_pin[0] ? 2'd0 : !row_pin[1] ? 2'd1 : !row_pin[2] ? 2'd2 : 2'd3;
    always @(posedge clk) begin
        t <= t + 10'd1;
        if (t == 10'd1023) c <= c + 2'd1;
        if (t == 10'd512 && row_pin != 4'hf) k <= {c, f};
    end

    genvar i;
    generate for (i = 0; i < 4; i = i + 1) begin : g
        assign col[i] = (c == i) ? 1'b0 : 1'bz;
    end endgenerate
    assign code = k;
endmodule
